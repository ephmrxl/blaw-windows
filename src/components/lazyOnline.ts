// Impor malas untuk pencarian online agar chunk utama `index` tetap < 500 kB.
import { lazy } from "react";

export const OnlineSearchViewLazy = lazy(() => import("./OnlineSearchView"));
export const OnlineRegulationPreviewDialogLazy = lazy(() =>
  import("./OnlineRegulationPreviewDialog"),
);
