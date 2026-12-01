// Real-world test sheets for layout L2 (ID strip). Build:
//   open tests/print/export-cards.html via tests/serve.py (writes tests/out/t*.svg)
//   typst compile --root . tests/print/l2-test-sheets.typ tests/out/l2-test-sheets.pdf
// Print at 100% ("Actual size").

#set page(paper: "us-letter", margin: (top: 1in, bottom: 0.75in, left: 0.65in, right: 0.65in))
#set text(font: "New Computer Modern", size: 10pt)

#let note(body) = block(width: 100%, inset: (bottom: 6pt), text(size: 9pt, fill: luma(90), body))

#let sheet(name, info, fill, img) = [
  #note[*#name* · #info \ *Fill:* #fill \ *Photos:* #raw(name + "-flat.jpg"), #raw(name + "-angle.jpg"), #raw(name + "-far.jpg") (card about 1/3 of the frame)]
  #align(center + horizon, img)
]

#sheet("t1", [25 questions, A–E, versions A–B, printed at 100%],
  [Q1–25 cycle A, B, C, D, E, A, B, … · version *B*],
  image("../out/t1.svg"))
#pagebreak()

#sheet("t2", [10 questions, true/false, no title (narrowest strip), printed at 100%],
  [T, F, T, F, …],
  image("../out/t2.svg"))
#pagebreak()

#sheet("t3", [50 questions, A–D, versions A–D, printed at 100%],
  [Q1–50 cycle A, B, C, D, A, … · version *C*],
  image("../out/t3.svg"))
#pagebreak()

#sheet("t4", [100 questions, A–E, scaled to 92% (too wide for the page at 100%)],
  [Q1–10 cycle A, B, C, D, E, A, …; leave Q11–100 blank],
  image("../out/t4.svg", width: 185mm))
#pagebreak()

// t5: laid out like the back page of a TEJ1O quiz, card enlarged to 170 mm.
#set page(footer: context {
  set text(size: 8pt, fill: luma(150))
  grid(columns: (1fr, 1fr), align(left)[TEJ1O — Programming Quiz: Karel + micro:bit], align(right)[Page 5])
})
#sheet("t5", [16 questions, A–E, versions A–B, quiz back page, enlarged to 170 mm wide],
  [TEJ1O key: C B D A C D C E B B E A C D A B · version *B*],
  image("../out/t5.svg", width: 170mm))
