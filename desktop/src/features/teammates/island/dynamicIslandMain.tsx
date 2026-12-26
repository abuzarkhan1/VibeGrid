import { createRoot } from "react-dom/client";
import "../../../styles/index.css";
import { DynamicIslandApp } from "./DynamicIslandApp";

const root = document.getElementById("root");
if (root) createRoot(root).render(<DynamicIslandApp />);
