import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { I18nProvider } from "./i18n";
import { LanguageGate } from "./components/LanguagePicker";
import SplashIntro from "./components/SplashIntro";
import { registerServiceWorker } from "./lib/pwa";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ToastProvider>
        <I18nProvider>
          <AuthProvider>
            <LanguageGate>
              <App />
            </LanguageGate>
            <SplashIntro />
          </AuthProvider>
        </I18nProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
);

registerServiceWorker();
