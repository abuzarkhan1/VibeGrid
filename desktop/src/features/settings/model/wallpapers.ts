import glacier from "../../../assets/wallpapers/glacier.jpg";
import obsidian from "../../../assets/wallpapers/obsidian.jpg";
import ethereal from "../../../assets/wallpapers/ethereal.jpg";
import kyoto from "../../../assets/wallpapers/kyoto.jpg";
import dusk from "../../../assets/wallpapers/dusk.jpg";
import midnight from "../../../assets/wallpapers/midnight.jpg";
import tide from "../../../assets/wallpapers/tide.png";
import summit from "../../../assets/wallpapers/summit.png";
import ember from "../../../assets/wallpapers/ember.png";
import cedar from "../../../assets/wallpapers/cedar.png";
import lilac from "../../../assets/wallpapers/lilac.png";

const legacy = [
  { path: "builtin:tide", name: "Morning tide", src: tide },
  { path: "builtin:summit", name: "Alpine moon", src: summit },
  { path: "builtin:ember", name: "Ember coast", src: ember },
  { path: "builtin:cedar", name: "Cedar mist", src: cedar },
  { path: "builtin:lilac", name: "Lilac dusk", src: lilac },
];

export const wallpapers = [
  { path: "builtin:glacier", name: "Glacier", src: glacier },
  { path: "builtin:obsidian", name: "Obsidian", src: obsidian },
  { path: "builtin:ethereal", name: "Ethereal", src: ethereal },
  { path: "builtin:kyoto", name: "Kyoto", src: kyoto },
  { path: "builtin:dusk", name: "Dusk", src: dusk },
  { path: "builtin:midnight", name: "Midnight", src: midnight },
];

export function presetWallpaper(path: string | null) {
  return [...wallpapers, ...legacy].find((item) => item.path === path);
}
