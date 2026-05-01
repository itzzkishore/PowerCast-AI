# Powercast AI - Intelligent Grid Forecasting & Decision Support

Powercast AI is a machine learning-powered forecasting engine and dashboard for electrical grid management, load shedding, and optimal power dispatch. It features an ensemble of 96 XGBoost Regressors predicting 24-hours ahead with conformal prediction (P10/P50/P90 confidence intervals).

## 🚀 Getting Started

### 1. Setup Environment
Rename the following files and add your API keys:
- Copy `.env.local` to `.env.local` and add your **Groq API Key** (for LLaMA-3 AI recommendations).
- Copy `backend/.env` to `backend/.env`.

*(Note: If you leave Supabase keys empty, the app will safely run in "Mock Database Mode".)*

### 2. Install Dependencies
**Frontend:**
```bash
npm install
# or
pnpm install
```

**Backend:**
```bash
python -m venv venv

# Windows
venv\Scripts\activate.bat
pip install -r backend\requirements.txt

# Mac/Linux
source venv/bin/activate
pip install -r backend/requirements.txt
```

### 3. Run the Project
Start the FastAPI Backend:
```bash
cd backend
python -m uvicorn app.main:app --reload
# Runs on http://localhost:8000
```

Start the Next.js Frontend Dashboard:
```bash
# in a new terminal at the root directory
npm run dev
# or
pnpm dev
# Runs on http://localhost:3000
```

---

## 📡 ESP32 & SCADA Real-Time Hardware Integration

To send live power load data from your ESP32 hardware to the AI Forecasting Engine, make an HTTP `POST` request to the backend's `realtime` endpoint via Wi-Fi.

### ESP32 C++ (Arduino IDE) Example Snippet:
```cpp
#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

const char* ssid = "YOUR_WIFI_SSID";
const char* password = "YOUR_WIFI_PASSWORD";
const char* serverUrl = "http://YOUR_COMPUTER_IP:8000/api/v1/data/realtime";

void sendRealtimeData(float currentLoadMW) {
  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;
    http.begin(serverUrl);
    http.addHeader("Content-Type", "application/json");

    // Create JSON Payload
    StaticJsonDocument<200> doc;
    doc["device_id"] = "ESP32_MAIN_GRID";
    
    // ISO8601 Timestamp (get this from an NTP server in full code)
    doc["timestamp"] = "2024-05-19T14:30:00Z"; 
    doc["output_mw"] = currentLoadMW;
    doc["region_code"] = "SOUTH_TN_TNEB";

    String requestBody;
    serializeJson(doc, requestBody);

    // Send POST
    int httpResponseCode = http.POST(requestBody);
    Serial.print("HTTP Response code: ");
    Serial.println(httpResponseCode);
    
    http.end();
  }
}
```

## 🧠 AI Integration (Groq LLaMA 3)
This project uses the `openai` SDK to connect to **Groq**. 
Groq is used because it provides free, lightning-fast inference for Large Language Models. 
1. Go to [console.groq.com](https://console.groq.com/keys)
2. Create an API Key.
3. Paste it into `.env.local` as `GROQ_API_KEY=your_key_here`.
4. The dashboard will automatically use LLaMA-3-8B to analyze the XGBoost forecasts and provide human-readable dispatch optimizations.
