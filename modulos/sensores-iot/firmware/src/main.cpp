/*
 * Firmware ESP32 — Sistema IoT Meteorológica (CP1)
 *
 * Lê temperatura e umidade de um DHT22, exibe os valores em tempo real
 * num LCD 20x4 I2C, sinaliza a faixa de temperatura com LEDs azul/vermelho
 * (transição por PWM) e envia periodicamente cada leitura para a API
 * FastAPI via POST /sensores/{SENSOR_ID}/leituras.
 *
 * O mesmo dado aparece em três lugares: no LCD, nos LEDs e no banco,
 * via POST /sensores/{SENSOR_ID}/leituras. Assim dá para demonstrar a
 * cadeia inteira do tema, coleta, processamento e persistência, sem
 * depender de olhar o Serial Monitor.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

// ---------- Configurações de rede — ajuste antes de gravar ----------
const char *WIFI_SSID = "SEU_WIFI";
const char *WIFI_PASSWORD = "SUA_SENHA";

// IP/host onde a API FastAPI está rodando (ex: IP da sua máquina na rede
// local, ou o endereço público se hospedada em nuvem). Nunca use
// 127.0.0.1 aqui — isso apontaria para o próprio ESP32.
const char *API_BASE_URL = "http://192.168.0.10:8000";

// ID do sensor já cadastrado via POST /sensores antes de ligar o firmware.
const int SENSOR_ID = 1;

// Tempo máximo (ms) esperando o Wi-Fi conectar antes de seguir em modo
// "offline" (o loop continua tentando reconectar em background).
const unsigned long WIFI_TIMEOUT_MS = 15000;

// Intervalo entre leituras/envios (ms). 30s é razoável para não
// sobrecarregar a API nem gerar tráfego desnecessário.
const unsigned long INTERVALO_CICLO_MS = 30000;

// ---------- DHT22 ----------
#define DHT_PIN 4
#define DHT_TYPE DHT22
DHT dht(DHT_PIN, DHT_TYPE);

// ---------- LEDs indicadores de temperatura ----------
// Azul acende para temperaturas frias, vermelho para quentes, com
// transição suave (PWM) entre os dois limiares.
#define LED_AZUL_PIN 25
#define LED_VERMELHO_PIN 26

// Abaixo disso, LED 100% azul. Acima disso, LED 100% vermelho.
// Intencionalmente mais estreito que os limiares de alerta do backend
// (35°C / 20% umidade, configurados em .env): o LED é um indicador visual
// imediato de conforto térmico; o alerta do backend marca condição crítica.
const float TEMP_FRIA_C = 15.0;
const float TEMP_QUENTE_C = 30.0;

// ---------- LCD 20x4 I2C ----------
// Endereço I2C mais comum para módulos PCF8574 é 0x27 (alguns vêm em 0x3F).
// Se o LCD não exibir nada, rode um sketch de I2C scanner para confirmar.
#define LCD_ENDERECO 0x27
#define LCD_COLUNAS 20
#define LCD_LINHAS 4
LiquidCrystal_I2C lcd(LCD_ENDERECO, LCD_COLUNAS, LCD_LINHAS);

unsigned long ultimoCiclo = 0;

// ---------- Wi-Fi ----------

void conectarWiFi() {
    Serial.printf("Conectando ao WiFi \"%s\"...\n", WIFI_SSID);
    lcd.setCursor(0, 0);
    lcd.print("Conectando WiFi...");

    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    unsigned long inicio = millis();

    while (WiFi.status() != WL_CONNECTED && millis() - inicio < WIFI_TIMEOUT_MS) {
        delay(500);
        Serial.print(".");
    }

    lcd.clear();
    if (WiFi.status() == WL_CONNECTED) {
        Serial.println("\nConectado! IP: " + WiFi.localIP().toString());
        lcd.setCursor(0, 0);
        lcd.print("WiFi conectado!");
        delay(1000);
    } else {
        Serial.println("\nNao foi possivel conectar ao WiFi dentro do tempo limite.");
        lcd.setCursor(0, 0);
        lcd.print("WiFi indisponivel");
        lcd.setCursor(0, 1);
        lcd.print("Modo local ativo");
        delay(1500);
    }
}

// Reconecta em background sem travar o loop, caso a conexão caia durante
// a demonstração — evita que o firmware fique "preso" tentando reconectar
// de forma bloqueante.
void reconectarWiFiSeNecessario() {
    if (WiFi.status() != WL_CONNECTED) {
        Serial.println("WiFi desconectado — tentando reconectar...");
        WiFi.disconnect();
        WiFi.reconnect();
    }
}

// ---------- LEDs ----------

void configurarLeds() {
    pinMode(LED_AZUL_PIN, OUTPUT);
    pinMode(LED_VERMELHO_PIN, OUTPUT);
}

// Mapeia a temperatura para intensidade de azul/vermelho (0-255) e escreve
// nos LEDs via PWM. Fora da faixa [TEMP_FRIA_C, TEMP_QUENTE_C] fica 100% na
// cor correspondente; dentro da faixa, faz uma transição linear entre as
// duas cores.
void atualizarLedsPelaTemperatura(float temperaturaC) {
    float t = (temperaturaC - TEMP_FRIA_C) / (TEMP_QUENTE_C - TEMP_FRIA_C);
    t = constrain(t, 0.0, 1.0);  // 0 = totalmente frio, 1 = totalmente quente

    int intensidadeVermelho = (int)(t * 255);
    int intensidadeAzul = (int)((1.0 - t) * 255);

    analogWrite(LED_VERMELHO_PIN, intensidadeVermelho);
    analogWrite(LED_AZUL_PIN, intensidadeAzul);
}

// Texto curto de status térmico, usado no LCD — mesma lógica de limiares
// usada para os LEDs, só que em palavras.
String statusTermico(float temperaturaC) {
    if (temperaturaC < TEMP_FRIA_C) return "FRIO";
    if (temperaturaC > TEMP_QUENTE_C) return "QUENTE";
    return "AGRADAVEL";
}

// ---------- LCD ----------

void configurarLcd() {
    lcd.init();
    lcd.backlight();
    lcd.setCursor(0, 0);
    lcd.print("IoT Meteorologica");
    lcd.setCursor(0, 1);
    lcd.print("Inicializando...");
    delay(1000);
    lcd.clear();
}

// Preenche uma linha inteira (20 colunas) para apagar resíduo de texto
// mais longo de uma leitura anterior, sem precisar de lcd.clear() a cada
// ciclo (que pisca o display).
void escreverLinha(int linha, const String &texto) {
    lcd.setCursor(0, linha);
    String linhaFormatada = texto;
    while (linhaFormatada.length() < LCD_COLUNAS) {
        linhaFormatada += " ";
    }
    lcd.print(linhaFormatada);
}

void exibirLeituraNoLcd(float temperatura, float umidade, bool envioOk) {
    escreverLinha(0, "IoT Meteorologica");
    escreverLinha(1, "T:" + String(temperatura, 1) + "C [" + statusTermico(temperatura) + "]");  // cabe nas 20 colunas
    escreverLinha(2, "Umid: " + String(umidade, 1) + " %");
    escreverLinha(3, WiFi.status() == WL_CONNECTED
                          ? (envioOk ? "API: envio OK" : "API: falha envio")
                          : "API: sem WiFi");
}

void exibirErroSensorNoLcd() {
    escreverLinha(0, "IoT Meteorologica");
    escreverLinha(1, "Erro ao ler DHT22");
    escreverLinha(2, "Verifique conexao");
    escreverLinha(3, "Tentando novamente");
}

// ---------- Envio HTTP ----------

bool enviarLeitura(float temperatura, float umidade) {
    if (WiFi.status() != WL_CONNECTED) {
        Serial.println("WiFi desconectado — leitura não enviada.");
        return false;
    }

    HTTPClient http;
    String url = String(API_BASE_URL) + "/sensores/" + String(SENSOR_ID) + "/leituras";
    http.begin(url);
    http.addHeader("Content-Type", "application/json");

    JsonDocument doc;
    doc["temperatura"] = temperatura;
    doc["umidade"] = umidade;

    String payload;
    serializeJson(doc, payload);

    int httpCode = http.POST(payload);
    bool sucesso = httpCode >= 200 && httpCode < 300;

    if (httpCode > 0) {
        Serial.printf("POST %s -> HTTP %d\n", url.c_str(), httpCode);
        Serial.println("Resposta: " + http.getString());
    } else {
        Serial.printf("Falha no POST: %s\n", http.errorToString(httpCode).c_str());
    }

    http.end();
    return sucesso;
}

// ---------- Ciclo principal ----------

void executarCicloDeLeitura() {
    float temperatura = dht.readTemperature();
    float umidade = dht.readHumidity();

    if (isnan(temperatura) || isnan(umidade)) {
        Serial.println("Falha ao ler o sensor DHT22 — tentando novamente no próximo ciclo.");
        exibirErroSensorNoLcd();
        return;
    }

    Serial.printf("Temp: %.1f C | Umidade: %.1f %%\n", temperatura, umidade);

    atualizarLedsPelaTemperatura(temperatura);
    bool envioOk = enviarLeitura(temperatura, umidade);
    exibirLeituraNoLcd(temperatura, umidade, envioOk);
}

void setup() {
    Serial.begin(115200);
    Wire.begin();  // SDA=21, SCL=22 por padrão no ESP32 — bate com o diagram.json

    dht.begin();
    configurarLeds();
    configurarLcd();
    conectarWiFi();
}

void loop() {
    reconectarWiFiSeNecessario();

    if (millis() - ultimoCiclo >= INTERVALO_CICLO_MS) {
        ultimoCiclo = millis();
        executarCicloDeLeitura();
    }
}
