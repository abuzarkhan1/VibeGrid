import tide from "../../../assets/wallpapers/tide.png";
import summit from "../../../assets/wallpapers/summit.png";
import ember from "../../../assets/wallpapers/ember.png";
import cedar from "../../../assets/wallpapers/cedar.png";
import lilac from "../../../assets/wallpapers/lilac.png";

export const wallpapers = [
  { path: "builtin:tide", name: "Morning tide", src: tide },
  { path: "builtin:summit", name: "Alpine moon", src: summit },
  { path: "builtin:ember", name: "Ember coast", src: ember },
  { path: "builtin:cedar", name: "Cedar mist", src: cedar },
  { path: "builtin:lilac", name: "Lilac dusk", src: lilac },
];

export function presetWallpaper(path: string | null) {
  return wallpapers.find((item) => item.path === path);
}
