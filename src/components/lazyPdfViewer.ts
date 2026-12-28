// Impor malas untuk PDF Viewer + pdfjs-dist agar chunk utama tetap ringan
// (meredam warning chunk > 500 kB). pdfjs hanya dimuat saat pertama kali
// viewer benar-benar dibuka.
import { lazy } from "react";

export const PdfViewerLazy = lazy(() => import("./PdfViewer"));
