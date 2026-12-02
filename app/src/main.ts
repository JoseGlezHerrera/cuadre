import { createApp } from "vue";
import App from "./App.vue";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/base.css";

// La app maneja datos financieros: no se deja cargar dentro de un iframe de otra web (clickjacking).
// En Android no aplica (el WebView carga la app como página principal).
let framed = false;
try {
  framed = window.top !== window.self;
} catch {
  framed = true; // acceso bloqueado al padre: está enmarcada por otro origen
}

if (framed) {
  document.body.textContent = "Por seguridad, Cuadre no se puede abrir dentro de otra página.";
} else {
  createApp(App).mount("#app");
}
