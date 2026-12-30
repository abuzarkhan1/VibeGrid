import type { AppView } from "../../features/workspace/model/appViewTabs";
import {
  Bot,
  ChartBreakoutSquare,
  DashboardSpeed,
  DashboardSquare,
  GitPullRequest,
  ListChecks,
  PencilRuler,
  Plug,
  Search,
  StickyNote,
  Zap,
  type IconComponent,
} from "../../shared/ui/icons";

export const APP_VIEW_ICONS: Record<AppView, IconComponent> = {
  search: Search,
  hubs: DashboardSpeed,
  inbox: GitPullRequest,
  notes: StickyNote,
  canvas: PencilRuler,
  tasks: ListChecks,
  board: DashboardSquare,
  automations: Zap,
  agents: Bot,
  plugins: Plug,
  usage: ChartBreakoutSquare,
};
