# Firmware ESP32 — Sistema IoT Meteorológica

Lê temperatura/umidade de um DHT22, exibe os valores em tempo real num LCD
20x4 I2C, sinaliza a faixa de temperatura com dois LEDs (azul/vermelho, com
transição por PWM) e envia periodicamente cada leitura via HTTP POST para
`/sensores/{id}/leituras` no backend.

As três saídas (LED, LCD, API) mostram camadas diferentes do mesmo dado:
o LED dá leitura instantânea de longe, o LCD mostra o valor exato sem
precisar de Serial Monitor, e a API prova que o dado está sendo
persistido e processado — cobre a cadeia inteira do tema (coleta →
processamento → persistência) numa demonstração só.

## Antes de gravar

1. Cadastre o sensor na API primeiro (a API precisa que o `sensor_id` já exista):
   ```bash
   curl -X POST http://SEU_IP:8000/sensores \
     -H "Content-Type: application/json" \
     -d '{"nome": "Estação Quintal", "localizacao": "São Paulo, SP"}'
   ```
   Anote o `id` retornado e ajuste `SENSOR_ID` em `src/main.cpp`.

2. Edite em `src/main.cpp`:
   - `WIFI_SSID` / `WIFI_PASSWORD`
   - `API_BASE_URL` — o IP da máquina onde o backend está rodando na sua
     rede local (ex: `http://192.168.0.10:8000`), **não** `127.0.0.1`
     (isso apontaria para o próprio ESP32).
   - `LCD_ENDERECO` — `0x27` é o endereço mais comum de módulos I2C
     PCF8574, mas alguns vêm em `0x3F`. Se o LCD ficar em branco, rode um
     sketch de "I2C scanner" (busca fácil no Google) para confirmar o
     endereço do seu módulo específico.

## Gravando no hardware real

```bash
cd firmware
pio run --target upload
pio device monitor
```

## Simulando no Wokwi (sem hardware)

```bash
cd firmware
pio run                 # compila o firmware
wokwi-cli .              # abre a simulação (ou use a extensão Wokwi no VS Code)
```

**Limitação importante:** o simulador Wokwi tem acesso a HTTP real pela
internet, mas **não enxerga sua rede local** (`192.168.x.x`) — então
`POST` para uma API rodando no seu próprio computador não vai funcionar
direto da simulação. Duas saídas:
- Exponha a API publicamente com `ngrok http 8000` e use a URL do ngrok em
  `API_BASE_URL` só durante o teste na simulação.
- Ou valide a lógica do firmware no Wokwi olhando o LCD, os LEDs e os logs
  no Serial Monitor (leitura do DHT22 e JSON montado corretamente), e faça
  o teste de ponta a ponta de verdade só com o hardware físico na mesma
  rede da API.

## Pinagem

| Componente             | ESP32 |
|-------------------------|-------|
| DHT22 VCC               | 3V3   |
| DHT22 GND               | GND   |
| DHT22 SDA (dado)        | GPIO4 |
| LED azul (ânodo)        | GPIO25 (via resistor 220Ω) |
| LED vermelho (ânodo)    | GPIO26 (via resistor 220Ω) |
| Cátodo dos LEDs         | GND   |
| LCD I2C — SDA           | GPIO21 (padrão do barramento `Wire` no ESP32) |
| LCD I2C — SCL           | GPIO22 (padrão do barramento `Wire` no ESP32) |
| LCD I2C — GND           | GND   |
| LCD I2C — VCC           | ver aviso abaixo |

### ⚠️ Aviso sobre a alimentação do LCD (hardware real)

No Wokwi, alimentar o LCD em `5V` funciona sem problema. **Em hardware
físico, prefira alimentar o módulo I2C do LCD em `3V3`.** Muitos backpacks
I2C (PCF8574) fazem pull-up das linhas SDA/SCL até a própria tensão de
alimentação do módulo — se ele estiver em 5V, as linhas I2C também sobem
para perto de 5V, e o GPIO do ESP32 tolera no máximo ~3.6V. Em 3V3 o
backlight fica um pouco mais fraco, mas o funcionamento é idêntico e sem
risco para os pinos do ESP32.

## Como o LED reage à temperatura

- Abaixo de **15°C**: LED 100% azul.
- Acima de **30°C**: LED 100% vermelho.
- Entre os dois: transição linear por PWM (mistura azul→vermelho conforme a
  temperatura sobe), em vez de um liga/desliga abrupto.

Esses limiares são deliberadamente diferentes dos limiares de alerta do
backend (35°C / 20% de umidade, em `.env`): o LED é um retrato visual
imediato de "está frio/quente agora", enquanto o alerta do backend marca
uma condição considerada crítica. Ajuste `TEMP_FRIA_C` e `TEMP_QUENTE_C`
em `src/main.cpp` se quiser outra faixa.

## O que aparece no LCD

```
IoT Meteorologica
Temp: 27.4 C  [AGRADAVEL]
Umid: 62.0 %
API: envio OK
```

A última linha reflete o resultado real do envio HTTP (`envio OK`,
`falha envio` se a API respondeu erro, ou `sem WiFi` se a conexão caiu) —
não é só decorativo, é diagnóstico durante a demonstração.

## Resiliência de conexão

O `loop()` verifica a cada ciclo se o Wi-Fi caiu e tenta reconectar sem
travar o restante do firmware (`reconectarWiFiSeNecessario`), e o
`WIFI_TIMEOUT_MS` no `setup()` evita que o firmware fique preso
indefinidamente tentando conectar antes de seguir em modo local (LCD e
LEDs continuam funcionando mesmo sem rede).

## Validação

O fluxo principal foi revisado contra a API do Arduino/ESP32 e o ciclo de
leitura de 30s foi conferido para garantir que dispara uma vez por
intervalo, sem envios duplicados, e que o cálculo de PWM dos LEDs produz
os valores esperados. Antes de gravar no hardware, rode `pio run` para
compilar com a toolchain do PlatformIO e confirmar que tudo está ok no
seu ambiente.
