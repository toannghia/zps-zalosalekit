import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { ToastProvider } from "./components/ui.tsx";
import "@fontsource-variable/montserrat";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

// Giao diện tối chỉ khi người dùng đã chọn (mặc định sáng)
if (localStorage.getItem("zps.theme") === "dark") document.documentElement.dataset.theme = "dark";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);
