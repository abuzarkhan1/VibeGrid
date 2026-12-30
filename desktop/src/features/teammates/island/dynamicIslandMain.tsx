import { followSignature } from "../../themes/signature/secondary";
import { initWorkspaceStyle } from "../../settings/model/workspaceStyle";
import { createRoot } from "react-dom/client";
import "../../../styles/index.css";
import { DynamicIslandApp } from "./DynamicIslandApp";

initWorkspaceStyle();
followSignature(true);
const root = document.getElementById("root");
if (root) createRoot(root).render(<DynamicIslandApp />);
