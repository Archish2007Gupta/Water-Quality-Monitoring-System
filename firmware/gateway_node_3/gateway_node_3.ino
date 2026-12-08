#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClient.h>
#include <espnow.h>
#include <user_interface.h>

const char* GATEWAY_ID = "NODE_3";
const char* WIFI_SSID = "One";
const char* WIFI_PASSWORD = "1029384756";
const char* SERVER_IP = "192.168.1.100";
const uint16_t SERVER_PORT = 5000;
const char* API_INGEST_KEY = "hydrosense-dev-key";

const uint8_t RING_BUFFER_CAPACITY = 20;
const uint8_t HTTP_MAX_RETRIES = 3;
const unsigned long HTTP_TIMEOUT_MS = 4000UL;
const unsigned long WIFI_RECONNECT_INTERVAL_MS = 10000UL;

typedef struct __attribute__((packed)) {
  char node_id[12];
  uint32_t sequence_id;
  float tds_ppm;
  float turbidity_ntu;
  float temperature_c;
  uint16_t raw_tds_adc;
  uint16_t raw_turb_adc;
} TelemetryPacket;

typedef struct {
  TelemetryPacket packet;
  int8_t rssi_dbm;
  uint8_t attempts;
} QueuedPacket;

QueuedPacket ringBuffer[RING_BUFFER_CAPACITY];
volatile uint8_t rbHead = 0;
volatile uint8_t rbTail = 0;
volatile uint8_t rbCount = 0;
volatile uint32_t rbOverflows = 0;

unsigned long lastWifiCheckMs = 0;

void onEspNowRecv(uint8_t* macAddr, uint8_t* incomingData, uint8_t len) {
  (void)macAddr;
  if (len != sizeof(TelemetryPacket)) {
    return;
  }

  if (rbCount >= RING_BUFFER_CAPACITY) {
    rbOverflows += 1;
    return;
  }

  QueuedPacket& slot = ringBuffer[rbTail];
  memcpy(&slot.packet, incomingData, sizeof(TelemetryPacket));
  slot.packet.node_id[sizeof(slot.packet.node_id) - 1] = '\0';
  slot.rssi_dbm = (int8_t)WiFi.RSSI();
  slot.attempts = 0;

  rbTail = (rbTail + 1) % RING_BUFFER_CAPACITY;
  rbCount += 1;
}

void connectWifi() {
  WiFi.persistent(false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - start) < 20000UL) {
    delay(250);
    yield();
  }

  Serial.println("HydroSense Gateway Initialized");
  Serial.print("GATEWAY_ID: ");
  Serial.println(GATEWAY_ID);
  Serial.print("STA_MAC: ");
  Serial.println(WiFi.macAddress());
  Serial.print("SOFTAP_MAC: ");
  Serial.println(WiFi.softAPmacAddress());
  Serial.print("WIFI_CHANNEL: ");
  Serial.println(WiFi.channel());
  Serial.print("LOCAL_IP: ");
  Serial.println(WiFi.localIP());
}

void initEspNow() {
  if (esp_now_init() != 0) {
    Serial.println("ESPNOW_INIT_FAILED");
    return;
  }
  esp_now_set_self_role(ESP_NOW_ROLE_SLAVE);
  esp_now_register_recv_cb(onEspNowRecv);
  Serial.println("ESPNOW_LISTENING");
}

bool forwardPacket(const QueuedPacket& item) {
  if (WiFi.status() != WL_CONNECTED) {
    return false;
  }

  char url[160];
  snprintf(url, sizeof(url), "http://%s:%u/api/v1/telemetry", SERVER_IP, SERVER_PORT);

  char payload[320];
  snprintf(
    payload,
    sizeof(payload),
    "{\"node_id\":\"%s\",\"gateway_id\":\"%s\",\"sequence_id\":%lu,\"tds_ppm\":%.2f,\"turbidity_ntu\":%.2f,\"temperature_c\":%.2f,\"raw_tds_adc\":%u,\"raw_turb_adc\":%u,\"rssi_dbm\":%d}",
    item.packet.node_id,
    GATEWAY_ID,
    (unsigned long)item.packet.sequence_id,
    item.packet.tds_ppm,
    item.packet.turbidity_ntu,
    item.packet.temperature_c,
    (unsigned int)item.packet.raw_tds_adc,
    (unsigned int)item.packet.raw_turb_adc,
    (int)item.rssi_dbm
  );

  WiFiClient client;
  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);

  if (!http.begin(client, url)) {
    return false;
  }

  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-api-key", API_INGEST_KEY);

  int httpCode = http.POST((uint8_t*)payload, strlen(payload));
  String body = httpCode > 0 ? http.getString() : "";
  http.end();

  Serial.print("FORWARD ");
  Serial.print(item.packet.node_id);
  Serial.print(" SEQ=");
  Serial.print(item.packet.sequence_id);
  Serial.print(" HTTP=");
  Serial.print(httpCode);
  if (body.length() > 0) {
    Serial.print(" BODY=");
    Serial.println(body);
  } else {
    Serial.println();
  }

  return (httpCode == 200 || httpCode == 201);
}

void setup() {
  Serial.begin(115200);
  delay(500);

  connectWifi();
  initEspNow();
}

void loop() {
  unsigned long now = millis();
  if (WiFi.status() != WL_CONNECTED && (now - lastWifiCheckMs) >= WIFI_RECONNECT_INTERVAL_MS) {
    lastWifiCheckMs = now;
    WiFi.reconnect();
  }

  if (rbCount > 0 && WiFi.status() == WL_CONNECTED) {
    noInterrupts();
    QueuedPacket item = ringBuffer[rbHead];
    interrupts();

    bool ok = forwardPacket(item);
    if (ok || (item.attempts + 1) >= HTTP_MAX_RETRIES) {
      noInterrupts();
      rbHead = (rbHead + 1) % RING_BUFFER_CAPACITY;
      rbCount -= 1;
      interrupts();
    } else {
      noInterrupts();
      ringBuffer[rbHead].attempts += 1;
      interrupts();
      delay(250);
    }
  }

  delay(15);
}
