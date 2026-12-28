\# Rule: Blaw! UI, Scaling \& Motion



1\. All user-facing labels, buttons, tooltips, empty states, and settings must be in natural Bahasa Indonesia.

2\. Color tokens:

&#x20;  - Primary: `#2563EB`

&#x20;  - Accent: `#38BDF8`

&#x20;  - Light mode: background `#F8FAFC`, sidebar `#EFF6FF`, cards `#FFFFFF`

&#x20;  - Dark mode: background `#0B1120`, sidebar `#0F172A`, cards `#1E293B`

&#x20;  - Status badges: `Berlaku` (emerald), `Diubah Sebagian` (amber), `Dicabut` (rose/red), `Terdampak Putusan MK` (violet).

3\. Strict `rem` scaling:

&#x20;  - Avoid hardcoded `px` for font sizes, padding, sidebar widths, or modal sizes (1px hairlines/borders are acceptable).

&#x20;  - Scale global UI (80%–130%) via root `html` font-size persisted in storage and bound to `Ctrl++`, `Ctrl+-`, and `Ctrl+0`.

&#x20;  - Keep a separate `--reader-font-scale` variable for legal article reading text.

&#x20;  - Verify no horizontal overflow or clipped controls at 80% and 130%.

4\. Motion (`motion/react`):

&#x20;  - Use spring physics (e.g., `stiffness: 380, damping: 32`) for sidebar toggle (`Ctrl+B`), active tab `layoutId`, modals, and split-pane transitions.

&#x20;  - Keep micro-interactions around 180–250ms and respect `prefers-reduced-motion`.



