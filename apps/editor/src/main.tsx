// Must stay first, see there.
import "./plain-http.ts";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "dockview-react/dist/styles/dockview.css";
import "@pagestead/ui/styles.css";
import "./app.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { start } from "./session.ts";

start();
createRoot(document.getElementById("root")!).render(<App />);
