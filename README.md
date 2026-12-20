<div align="center">

# RadCAD — Radiation Shielding Studio

**A browser-based 2D/3D CAD workspace where room geometry and radiation physics stay connected in real time.**

[![Live App](https://img.shields.io/badge/Live_Demo-Open_RadCAD-0ea5e9?style=for-the-badge)](https://ais-pre-jex3jjngeztyuzgzppnt3r-755585857470.europe-west2.run.app)
![React 19](https://img.shields.io/badge/React-19-20232a?style=for-the-badge&logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-5+-3178c6?style=for-the-badge&logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-3D_View-000000?style=for-the-badge&logo=three.js&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06b6d4?style=for-the-badge&logo=tailwindcss&logoColor=white)

**[Launch RadCAD →](https://ais-pre-jex3jjngeztyuzgzppnt3r-755585857470.europe-west2.run.app)**

</div>

---

## Why RadCAD?

During a radiation protection course at **Tampere University**, shielding design quickly split into two disconnected workflows: drawing the room layout in CAD software and checking attenuation math somewhere else.

**RadCAD** brings both worlds into one fast browser workspace. Move a wall, swap a material, or adjust lead equivalence and watch the radiation field, contours, and shielding metrics respond immediately—no heavy desktop installation required.

---

## Key Features

- **Precision 2D CAD Drafting** — Sketch and edit walls, shielded doors, lead-glass windows, and radiation sources with named layers, CAD-style commands, item removal, and a **Scissor** tool to trim geometry.
- **DXF Import & Export** — Load existing AutoCAD `.dxf` drawings straight into the workspace, edit barriers, and export your layout back out.
- **Live Beer-Lambert Dose Field** — Real-time 2D attenuation heatmaps with selectable color scales (`Thermal`, `Viridis`, `Amber`) that update as you drag wall thickness or reposition sources.
- **Ray-Trace Attenuation Inspector** — Trace a line across the room to inspect a live log-scale attenuation curve and barrier-by-barrier breakdown in `µSv/h`.
- **Shielding Analysis Suite** — Run **NCRP 147** dose assessments, **Compare Materials** (HVL / TVL, weight, and relative cost), and plot **Isotope Decay** over time.
- **Interactive 3D Cutaway** — Switch between 2D drafting and a live **Three.js** 3D cutaway (`Iso` and `Top` views) with the dose heatmap projected onto the floor.
- **Engineering Reports** — Generate clean, print-ready shielding compliance sheets and material takeoffs directly from your current design.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite |
| **Styling** | Tailwind CSS v4, Lucide Icons |
| **2D / 3D Rendering** | HTML5 Canvas 2D, Three.js |
| **Physics & CAD Engine** | Custom Beer-Lambert ray-tracing, NCRP 147 solver, DXF parser |

---

## Quick Start

Run RadCAD locally in three steps:

```bash
# 1. Clone the repository
git clone https://github.com/zanydruid6/radcad-shielding-studio.git
cd radcad-shielding-studio

# 2. Install dependencies
npm install

# 3. Start the development server
npm run dev
