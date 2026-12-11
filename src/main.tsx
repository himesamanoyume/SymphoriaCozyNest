import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { installAutoTerms } from "./glossary";
import "./styles.css";

// 全站专有名词吐司：挂在 DOM 上，任何页面的纯文本都能命中，不依赖逐处包装。
installAutoTerms();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
