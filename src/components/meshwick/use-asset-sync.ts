import { useEffect, useState } from "react";
import { sanitizeAssets, type PrefabAsset } from "@/lib/meshwick/assets";
import { readAssetLibrary, writeAssetLibrary } from "@/lib/meshwick/asset-db";
import { useAssetLibrary } from "@/lib/meshwick/asset-store";

type SessionRef = { current: string };

/**
 * Loads the browser-local prefab library and mirrors it with the live MCP
 * session. The asset endpoint is separate from the 700 ms scene pull so large
 * prefab payloads do not have to travel through the scene JSON.
 */
export function useAssetLibrarySync(session: SessionRef, onStatus: (text: string) => void): boolean {
  const [ready, setReady] = useState(false);
  const assets = useAssetLibrary((state) => state.assets);

  useEffect(() => {
    if (!ready) return;
    void writeAssetLibrary(assets).catch(() => onStatus("Local asset library could not be saved."));
  }, [assets, ready, onStatus]);

  useEffect(() => {
    let cancelled = false;
    let booted = false;
    let rev = 0;
    let lastPushed = "";
    let timer: number | null = null;
    const headers = () => ({ "content-type": "application/json", "mcp-session-id": session.current });
    const apply = (list: PrefabAsset[]) => useAssetLibrary.getState().replace(list);
    const persist = async (list: PrefabAsset[]) => {
      try {
        await writeAssetLibrary(list);
      } catch {
        // Local persistence failure is surfaced by the effect above.
      }
    };
    const waitForSession = async () => {
      for (let i = 0; i < 40 && session.current === "meshwick_local"; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 50));
      }
      return session.current;
    };

    const tick = async () => {
      if (cancelled || !booted) return;
      const current = useAssetLibrary.getState().assets;
      const json = JSON.stringify(current);
      if (json !== lastPushed) {
        const stamp = Math.max(Date.now(), rev + 1);
        lastPushed = json;
        rev = stamp;
        try {
          const response = await fetch("/api/assets", {
            method: "POST",
            headers: headers(),
            body: JSON.stringify({ assets: current, rev: stamp }),
          });
          if (response.status === 413) {
            onStatus("Your asset library is too large for live MCP sync; it is still saved locally.");
            return;
          }
          const data = await response.json();
          if (typeof data.rev === "number") rev = data.rev;
          if (Array.isArray(data.assets)) {
            const adopted = sanitizeAssets(data.assets);
            if (JSON.stringify(adopted) !== JSON.stringify(current)) {
              apply(adopted);
              await persist(adopted);
              lastPushed = JSON.stringify(adopted);
            }
          }
        } catch {
          // Local-only mode; the next tick retries if the dev server is back.
        }
      }
      try {
        const response = await fetch(`/api/assets?since=${rev}`, { headers: headers() });
        const data = await response.json();
        if (Array.isArray(data.assets)) {
          const adopted = sanitizeAssets(data.assets);
          if (JSON.stringify(adopted) !== JSON.stringify(useAssetLibrary.getState().assets)) {
            apply(adopted);
            await persist(adopted);
            lastPushed = JSON.stringify(adopted);
            onStatus("Your asset library was updated by an agent.");
          }
        }
        if (typeof data.rev === "number") rev = data.rev;
      } catch {
        // Keep working from the local copy.
      }
    };

    const boot = async () => {
      const local = await readAssetLibrary();
      if (cancelled) return;
      await waitForSession();
      let serverAssets: PrefabAsset[] = [];
      let serverRev = 0;
      try {
        const response = await fetch("/api/assets?since=0", { headers: headers() });
        const data = await response.json();
        serverAssets = sanitizeAssets(data.assets);
        serverRev = typeof data.rev === "number" ? data.rev : 0;
      } catch {
        // The local library is still usable without the dev server.
      }
      if (cancelled) return;
      if (local.length) {
        const stamp = Math.max(Date.now(), serverRev + 1);
        apply(local);
        lastPushed = JSON.stringify(local);
        rev = stamp;
        try {
          const response = await fetch("/api/assets", {
            method: "POST",
            headers: headers(),
            body: JSON.stringify({ assets: local, rev: stamp }),
          });
          if (response.status === 413) onStatus("Your asset library is too large for live MCP sync; it is still saved locally.");
          else {
            const data = await response.json();
            if (typeof data.rev === "number") rev = data.rev;
          }
        } catch {
          // Local-only mode.
        }
      } else if (serverAssets.length) {
        apply(serverAssets);
        lastPushed = JSON.stringify(serverAssets);
        rev = serverRev;
      } else {
        lastPushed = "[]";
        rev = serverRev;
      }
      await persist(useAssetLibrary.getState().assets);
      booted = true;
      if (!cancelled) {
        setReady(true);
        timer = window.setInterval(() => void tick(), 2200);
      }
    };

    void boot();
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [session, onStatus]);

  return ready;
}
