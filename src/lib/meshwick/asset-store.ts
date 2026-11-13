import { create } from "zustand";
import type { PrefabAsset } from "./assets";

type AssetLibraryState = {
  assets: PrefabAsset[];
  replace: (assets: PrefabAsset[]) => void;
  add: (asset: PrefabAsset) => void;
  remove: (id: string) => void;
};

/** Browser-local asset library. Persisted by the Studio asset sync hook. */
export const useAssetLibrary = create<AssetLibraryState>((set) => ({
  assets: [],
  replace: (assets) => set({ assets }),
  add: (asset) => set((state) => ({ assets: [...state.assets, asset] })),
  remove: (id) => set((state) => ({ assets: state.assets.filter((asset) => asset.id !== id) })),
}));
