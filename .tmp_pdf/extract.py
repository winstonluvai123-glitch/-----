import sys, pymupdf
src = sys.argv[1]; outdir = sys.argv[2]
doc = pymupdf.open(src)
print("pages:", len(doc))
alltxt = []
for i, page in enumerate(doc):
    t = page.get_text("text")
    alltxt.append(f"\n===== PAGE {i+1} =====\n" + t)
    pix = page.get_pixmap(dpi=150)
    pix.save(f"{outdir}/page_{i+1}.png")
open(f"{outdir}/text_pymupdf.txt", "w", encoding="utf-8").write("".join(alltxt))
print("fonts page1:", [f[3] for f in doc[0].get_fonts()])
