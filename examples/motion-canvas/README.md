# Orbit study

A native Motion Canvas TSX generator animates a white outlined circle over a near-black canvas. It uses Motion Canvas signals, easing and parallel animation.

Create a Motion Canvas project in the studio to use this starter, or bundle it from the repository root:

```powershell
node engines/motion-canvas/render.mjs examples/motion-canvas/main.tsx examples/motion-canvas/output.html
```

Open the resulting HTML to play, pause, seek or export a PNG. **Record WebM** captures one iteration of real canvas animation in the browser; **Download WebM** saves it locally, and **Save WebM to studio** persists it in render history when embedded. Recording is video only and runs in real time. The TSX scene also works in a regular upstream Motion Canvas project by importing it with `?scene`.
