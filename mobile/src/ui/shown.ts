import { NavigationContext } from "@react-navigation/native"
import { useContext, useEffect, useState } from "react"

export function useShown() {
  const nav = useContext(NavigationContext)
  const [shown, setShown] = useState(() => nav?.isFocused() ?? true)
  useEffect(() => {
    if (!nav) return
    setShown(nav.isFocused())
    const drops = [
      nav.addListener("focus", () => setShown(true)),
      nav.addListener("blur", () => setShown(false)),
    ]
    return () => drops.forEach(drop => drop())
  }, [nav])
  return shown
}
