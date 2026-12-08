#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClient.h>
#include <espnow.h>
#include <user_interface.h>
#include <OneWire.h>
#include <DallasTemperature.h>

#define ONE_WIRE_BUS D4
#define TDS_POWER_PIN D5
#define TURB_POWER_PIN D6
#define ANALOG_PIN A0

#define USE_ESPNOW_GATEWAY false

const char* NODE_ID = "NODE_2";
const char* WIFI_SSID = "One";
const char* WIFI_PASSWORD = "1029384756";
const char* SERVER_IP = "192.168.1.100";
const uint16_t SERVER_PORT = 5000;
const char* API_INGEST_KEY = "hydrosense-dev-key";
const uint8_t WIFI_CHANNEL = 1;
uint8_t GATEWAY_MAC[6] = { 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF };

const float TDS_MAX_PPM = 500.0f;
const float TURB_MAX_NTU = 5.0f;
const float TEMP_MAX_C = 35.0f;
const float VREF = 3.3f;
const float DIODE_DROP = 0.55f;
const unsigned long SAMPLE_INTERVAL_MS = 3000UL;
const uint8_t ESPNOW_MAX_RETRIES = 3;
const unsigned long ESPNOW_ACK_TIMEOUT_MS = 350UL;

typedef struct __attribute__((packed)) {
  char node_id[12];
  uint32_t sequence_id;
  float tds_ppm;
  float turbidity_ntu;
  float temperature_c;
  uint16_t raw_tds_adc;
  uint16_t raw_turb_adc;
} TelemetryPacket;

OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature tempSensor(&oneWire);
ESP8266WebServer localServer(80);

float latestTemp = 0.0f;
float latestTDS = 0.0f;
float latestTurb = 0.0f;
uint16_t latestRawTDS = 0;
uint16_t latestRawTurb = 0;
bool isAlert = false;
uint32_t sequenceId = 0;
unsigned long lastCycleTime = 0;
unsigned long lastWifiReconnectMs = 0;

volatile bool espNowSendDone = false;
volatile bool espNowSendOk = false;

void onEspNowSent(uint8_t* macAddr, uint8_t sendStatus) {
  (void)macAddr;
  espNowSendOk = (sendStatus == 0);
  espNowSendDone = true;
}

void ensureSensorsPoweredOff() {
  digitalWrite(TDS_POWER_PIN, LOW);
  digitalWrite(TURB_POWER_PIN, LOW);
}

void powerOffRadio() {
  esp_now_deinit();
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  WiFi.forceSleepBegin();
  delay(2);
}

int readAveragedADC() {
  long sum = 0;
  for (int i = 0; i < 10; i++) {
    sum += analogRead(ANALOG_PIN);
    delay(15);
  }
  return (int)(sum / 10);
}

void handleOptions() {
  localServer.sendHeader("Access-Control-Allow-Origin", "*");
  localServer.sendHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  localServer.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  localServer.send(204);
}

void handleData() {
  localServer.sendHeader("Access-Control-Allow-Origin", "*");
  localServer.sendHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  char json[256];
  snprintf(
    json,
    sizeof(json),
    "{\"nodeId\":\"%s\",\"sequenceId\":%lu,\"temperature\":%.1f,\"tds\":%.0f,\"turbidity\":%.1f,\"rawTdsAdc\":%u,\"rawTurbAdc\":%u,\"alert\":%s}",
    NODE_ID,
    (unsigned long)sequenceId,
    latestTemp,
    latestTDS,
    latestTurb,
    (unsigned int)latestRawTDS,
    (unsigned int)latestRawTurb,
    isAlert ? "true" : "false"
  );

  localServer.send(200, "application/json", json);
}

bool sendViaEspNow(const TelemetryPacket& packet) {
  ensureSensorsPoweredOff();
  delay(20);

  WiFi.forceSleepWake();
  delay(2);
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  wifi_set_channel(WIFI_CHANNEL);

  if (esp_now_init() != 0) {
    powerOffRadio();
    return false;
  }

  esp_now_set_self_role(ESP_NOW_ROLE_CONTROLLER);
  esp_now_register_send_cb(onEspNowSent);
  esp_now_add_peer(GATEWAY_MAC, ESP_NOW_ROLE_SLAVE, WIFI_CHANNEL, NULL, 0);

  bool delivered = false;
  for (uint8_t attempt = 1; attempt <= ESPNOW_MAX_RETRIES; attempt++) {
    espNowSendDone = false;
    espNowSendOk = false;

    int rc = esp_now_send(GATEWAY_MAC, (uint8_t*)&packet, sizeof(packet));
    if (rc == 0) {
      unsigned long waitStart = millis();
      while (!espNowSendDone && (millis() - waitStart) < ESPNOW_ACK_TIMEOUT_MS) {
        delay(5);
        yield();
      }
      if (espNowSendDone && espNowSendOk) {
        delivered = true;
        break;
      }
    }
    delay(80);
  }

  powerOffRadio();
  return delivered;
}

bool sendViaHttpDirect(const TelemetryPacket& packet) {
  ensureSensorsPoweredOff();
  if (WiFi.status() != WL_CONNECTED) {
    return false;
  }

  char url[160];
  snprintf(url, sizeof(url), "http://%s:%u/api/v1/telemetry", SERVER_IP, SERVER_PORT);

  char payload[288];
  snprintf(
    payload,
    sizeof(payload),
    "{\"node_id\":\"%s\",\"sequence_id\":%lu,\"tds_ppm\":%.2f,\"turbidity_ntu\":%.2f,\"temperature_c\":%.2f,\"raw_tds_adc\":%u,\"raw_turb_adc\":%u,\"rssi_dbm\":%d}",
    packet.node_id,
    (unsigned long)packet.sequence_id,
    packet.tds_ppm,
    packet.turbidity_ntu,
    packet.temperature_c,
    (unsigned int)packet.raw_tds_adc,
    (unsigned int)packet.raw_turb_adc,
    (int)WiFi.RSSI()
  );

  for (uint8_t attempt = 0; attempt < 2; attempt++) {
    WiFiClient client;
    HTTPClient http;
    http.setTimeout(3000);
    if (http.begin(client, url)) {
      http.addHeader("Content-Type", "application/json");
      http.addHeader("x-api-key", API_INGEST_KEY);
      int httpCode = http.POST((uint8_t*)payload, strlen(payload));
      http.end();
      if (httpCode == 200 || httpCode == 201) {
        return true;
      }
    }
    if (attempt == 0) {
      delay(200);
    }
  }

  return false;
}

void readAndTransmitSensors() {
  ensureSensorsPoweredOff();

  tempSensor.requestTemperatures();
  float temperatureC = tempSensor.getTempCByIndex(0);
  if (temperatureC == DEVICE_DISCONNECTED_C || temperatureC < -50.0f) {
    temperatureC = 25.0f;
  }

  digitalWrite(TURB_POWER_PIN, LOW);
  digitalWrite(TDS_POWER_PIN, HIGH);
  delay(300);
  int rawTDS = readAveragedADC();
  digitalWrite(TDS_POWER_PIN, LOW);

  float tdsVoltage = (rawTDS / 1023.0f) * VREF;
  if (rawTDS > 5) tdsVoltage += DIODE_DROP;
  float compensationCoeff = 1.0f + 0.02f * (temperatureC - 25.0f);
  float compensatedVoltage = tdsVoltage / compensationCoeff;
  float tdsValue = (133.42f * pow(compensatedVoltage, 3)
                  - 255.86f * pow(compensatedVoltage, 2)
                  + 857.39f * compensatedVoltage) * 0.5f;
  if (tdsValue < 0.0f) tdsValue = 0.0f;

  digitalWrite(TDS_POWER_PIN, LOW);
  digitalWrite(TURB_POWER_PIN, HIGH);
  delay(300);
  int rawTurb = readAveragedADC();
  digitalWrite(TURB_POWER_PIN, LOW);

  ensureSensorsPoweredOff();

  float turbVoltage = (rawTurb / 1023.0f) * VREF;
  if (rawTurb > 5) turbVoltage += DIODE_DROP;
  (void)turbVoltage;
  float turbidityNTU = map(constrain(rawTurb, 0, 1023), 0, 1023, 1000, 0) / 100.0f;

  sequenceId += 1;
  latestTemp = temperatureC;
  latestTDS = tdsValue;
  latestTurb = turbidityNTU;
  latestRawTDS = (uint16_t)constrain(rawTDS, 0, 1023);
  latestRawTurb = (uint16_t)constrain(rawTurb, 0, 1023);
  isAlert = (tdsValue > TDS_MAX_PPM || turbidityNTU > TURB_MAX_NTU || temperatureC > TEMP_MAX_C);

  TelemetryPacket packet;
  memset(&packet, 0, sizeof(packet));
  strncpy(packet.node_id, NODE_ID, sizeof(packet.node_id) - 1);
  packet.sequence_id = sequenceId;
  packet.tds_ppm = tdsValue;
  packet.turbidity_ntu = turbidityNTU;
  packet.temperature_c = temperatureC;
  packet.raw_tds_adc = latestRawTDS;
  packet.raw_turb_adc = latestRawTurb;

  bool txResult = false;
#if USE_ESPNOW_GATEWAY
  txResult = sendViaEspNow(packet);
#else
  txResult = sendViaHttpDirect(packet);
#endif

  Serial.print("NODE="); Serial.print(packet.node_id);
  Serial.print(" SEQ="); Serial.print(packet.sequence_id);
  Serial.print(" TEMP="); Serial.print(packet.temperature_c, 1);
  Serial.print(" TDS="); Serial.print(packet.tds_ppm, 0);
  Serial.print(" RAW_TDS="); Serial.print(packet.raw_tds_adc);
  Serial.print(" TURB="); Serial.print(packet.turbidity_ntu, 1);
  Serial.print(" RAW_TURB="); Serial.print(packet.raw_turb_adc);
  Serial.print(" TX="); Serial.print(txResult ? "OK" : "FAIL");
  Serial.print(" STATUS="); Serial.println(isAlert ? "ALERT" : "OK");
}

void setup() {
  Serial.begin(115200);
  delay(500);

  pinMode(TDS_POWER_PIN, OUTPUT);
  pinMode(TURB_POWER_PIN, OUTPUT);
  ensureSensorsPoweredOff();

  tempSensor.begin();
  WiFi.persistent(false);

#if USE_ESPNOW_GATEWAY
  powerOffRadio();
  Serial.println("HydroSense Node Initialized (ESP-NOW Mode)");
  Serial.print("NODE_ID: ");
  Serial.println(NODE_ID);
#else
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long connectStart = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - connectStart) < 20000UL) {
    delay(300);
    yield();
  }

  Serial.println("HydroSense Node Initialized (Wi-Fi STA Mode)");
  Serial.print("NODE_ID: ");
  Serial.println(NODE_ID);
  Serial.print("LOCAL_DATA_URL: http://");
  Serial.print(WiFi.localIP());
  Serial.println("/data");

  localServer.on("/data", HTTP_GET, handleData);
  localServer.on("/data", HTTP_OPTIONS, handleOptions);
  localServer.begin();
#endif
}

void loop() {
#if !USE_ESPNOW_GATEWAY
  localServer.handleClient();
  unsigned long now = millis();
  if (WiFi.status() != WL_CONNECTED && (now - lastWifiReconnectMs) >= 10000UL) {
    lastWifiReconnectMs = now;
    WiFi.reconnect();
  }
#endif

  if (millis() - lastCycleTime >= SAMPLE_INTERVAL_MS) {
    lastCycleTime = millis();
    readAndTransmitSensors();
  }
}
