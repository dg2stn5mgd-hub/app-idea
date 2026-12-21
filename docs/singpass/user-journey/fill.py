# Fill Singpass's Myinfo User Journey template for Carriage. Run: python3 -I fill.py stage1.pptx out.pptx
import sys, os, copy
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.oxml.ns import qn

HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(HERE, "shots")
prs = Presentation(sys.argv[1])
S = prs.slides
INK, MUTED, LINE = RGBColor(0x26, 0x26, 0x26), RGBColor(0x5A, 0x5A, 0x5A), RGBColor(0xC8, 0xC8, 0xC8)

def shape(slide, sid):
    return next(s for s in slide.shapes if s.shape_id == sid)

def set_para(p, text):
    """Replace a paragraph's text, keeping the first run's formatting."""
    runs = p.runs
    runs[0].text = text
    for r in runs[1:]:
        r._r.getparent().remove(r._r)

def clear_frame(sh):
    """Empty a template frame (keeps its border) so pictures can sit inside it."""
    tf = sh.text_frame
    for p in list(tf.paragraphs)[1:]:
        p._p.getparent().remove(p._p)
    set_para(tf.paragraphs[0], " ") if tf.paragraphs[0].runs else None

def picture(slide, name, x, y, h):
    pic = slide.shapes.add_picture(os.path.join(SHOTS, name), Inches(x), Inches(y), height=Inches(h))
    pic.line.color.rgb = LINE
    pic.line.width = Pt(0.75)
    return pic

def caption(slide, x, y, w, text):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(0.35))
    tf = tb.text_frame; tf.word_wrap = True
    r = tf.paragraphs[0].add_run(); r.text = text
    r.font.name = "Poppins"; r.font.size = Pt(11); r.font.color.rgb = MUTED
    return tb

def notes(slide, x, y, w, h, items):
    """Short notes beside a screenshot: a bold label, then plain text."""
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame; tf.word_wrap = True
    for i, (label, text) in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.space_after = Pt(10)
        for t, bold in ((label, True), (text, False)):
            if not t: continue
            r = p.add_run(); r.text = t
            r.font.name = "Poppins SemiBold" if bold else "Poppins"
            r.font.size = Pt(14); r.font.color.rgb = INK
    return tb

# ---------- 1. Title ----------
title = shape(S[0], 433).text_frame.paragraphs
set_para(title[0], "CARRIAGE LABS (Carriage)")
set_para(title[1], "User Journey for Integrating with Myinfo")
set_para(shape(S[0], 434).text_frame.paragraphs[0], "Version 1.2 · 21 December 2026")

# ---------- 2. Scope justification ----------
sl = S[1]
set_para(shape(sl, 585).text_frame.paragraphs[0],
         "Use Case: Age and identity check at sign-up for Carriage, a friendship app for JC students aged 16 to 18")
uc = shape(sl, 585); uc.width = Inches(12.4)
table = shape(sl, 584).table
rows = [
    ("1", "name", "Carriage is only for junior college students. The name retrieved from Myinfo shows each account belongs to a real person. "
                  "It's shown back to the student, and kept so our safety team can identify an account when handling a report. "
                  "Other students only see the first name the student chooses."),
    ("2", "date of birth", "Carriage is only for students aged 16 to 18, and they only meet others in the same age group. "
                           "Carriage uses the date of birth to check the student's age at sign-up; anyone outside 16 to 18 can't join. "
                           "Other students only see the age, never the date of birth."),
]
for r, values in enumerate(rows, start=1):
    for c, v in enumerate(values):
        cell = table.cell(r, c)
        p = cell.text_frame.paragraphs[0]
        if p.runs: set_para(p, v)
        else:
            run = p.add_run(); run.text = v
        for run in p.runs: run.font.size = Pt(11)
tbl = table._tbl
for tr in list(tbl.findall(qn("a:tr")))[3:]:      # only two scopes: drop the empty rows 3 to 6
    tbl.remove(tr)
tsh = shape(sl, 584)
tsh.width = Inches(12.4)
cols = tbl.find(qn("a:tblGrid")).findall(qn("a:gridCol"))
for col, w in zip(cols, (0.6, 1.8, 10.0)):
    col.set("w", str(int(Inches(w))))

# ---------- 3. Step 1: the form, with Sign up with Singpass or fill in by hand ----------
sl = S[2]
frame = shape(sl, 593); clear_frame(frame)
picture(sl, "1-form.png", 4.45, 0.85, 5.55)
notes(sl, 7.35, 1.15, 4.75, 5.3, [
    ("Where: ", "the \"About you\" step of signing up for Carriage (a web app, opened on the student's phone)."),
    ("Sign up with Singpass: ", "the official black button, with an approved label. One tap goes to Singpass to retrieve the student's name and date of birth from Myinfo."),
    ("Or fill in by hand: ", "the First name and Birthday fields are right below, so Singpass is always optional."),
    ("We say why: ", "the card explains that the name and date of birth are filled in from Myinfo, that Carriage itself then checks the age, and that Carriage never sees the NRIC."),
])

# ---------- 5. Step 3: the consent page (a screenshot from Singpass staging) ----------
sl = S[4]
consent = [f for f in ("3-consent.png", "3-consent.jpg", "3-consent.jpeg") if os.path.exists(os.path.join(SHOTS, f))]
if consent:
    frame = shape(sl, 610); clear_frame(frame)
    picture(sl, consent[0], 5.15, 0.85, 5.55)
    notes(sl, 8.0, 1.15, 4.15, 5.3, [
        ("Where: ", "Singpass staging (login.stg-id.singpass.gov.sg), with a Myinfo test person, on an iPad."),
        ("Scopes asked for: ", "Principal Name and Date of Birth only (plus openid)."),
        ("Purpose shown: ", "\"Verifying that you are a real person aged 16 to 18, so you can safely meet other JC students on your MRT ride.\""),
        ("Cancel: ", "returns to Carriage with a message, and the student can fill in the form by hand."),
    ])

# ---------- 6. Step 4: the form after Singpass ----------
sl = S[5]
frame = shape(sl, 617); clear_frame(frame)
picture(sl, "4-verified.png", 4.35, 0.85, 5.55)
notes(sl, 7.25, 1.0, 4.9, 5.6, [
    ("The card: ", "\"The following data has been retrieved from Singpass\", and that the full name and date of birth can't be changed."),
    ("Full name (from Singpass): ", "the complete Principal Name, shown exactly as retrieved in its own read-only field. It can't be edited."),
    ("Date of birth (from Singpass): ", "shown exactly as retrieved in a read-only field."),
    ("Typed by the student, editable: ", "first name (what other students see), gender and a one-line bio. JC is fixed for this pilot."),
    ("Cancel: ", "Back (top left) leaves this step. Nothing is saved until the student taps \"Create my account\" at the end, and they can delete the account later in the app."),
])

# ---------- 7. Step 5: Singpass unavailable ----------
sl = S[6]
frame = shape(sl, 625); clear_frame(frame)
picture(sl, "5-unavailable.png", 4.25, 0.85, 5.1)
caption(sl, 4.25, 6.02, 2.3, "Singpass unavailable")
picture(sl, "5-manual.png", 6.75, 0.85, 5.1)
caption(sl, 6.75, 6.02, 2.3, "Carrying on by hand")
notes(sl, 9.3, 1.0, 2.9, 5.6, [
    ("If Singpass or Myinfo fails, ", "a message says so (here: \"Singpass isn't available right now\") and the student can try again."),
    ("Or carry on: ", "they type their first name and birthday and continue to the next step."),
])

prs.save(sys.argv[2])
print("saved", sys.argv[2], "consent screenshot:", consent[0] if consent else "not yet")
