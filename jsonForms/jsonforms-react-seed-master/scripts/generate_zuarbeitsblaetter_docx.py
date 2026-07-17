from docx import Document
from docx.shared import Cm, Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import (
    WD_TABLE_ALIGNMENT,
    WD_CELL_VERTICAL_ALIGNMENT,
    WD_ROW_HEIGHT_RULE,
)
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
import json
import re
import sys
from pathlib import Path


# A4 portrait with the margins below gives 19.8 cm usable page width:
# 21.0 - 0.8 left margin - 0.4 right margin = 19.8 cm
PAGE_CONTENT_WIDTH_CM = 19.8


def set_cell_shading(cell, fill="D9EAF7"):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)


def safe_filename(value):
    value = str(value or "").strip()
    value = re.sub(r"[^a-zA-Z0-9_.-]+", "_", value)
    return value or "zuarbeitsblatt"


def generate_existing_zuarbeitsblaetter(input_dir, output_dir):
    input_dir = Path(input_dir)
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    generated = []

    for json_path in sorted(input_dir.glob("*.json")):
        try:
            with json_path.open("r", encoding="utf-8") as f:
                item = json.load(f)

            if not isinstance(item, dict):
                continue

            item_id = item.get("id") or json_path.stem
            modul = item.get("modul", {})

            if not isinstance(modul, dict):
                continue

            output_path = output_dir / f"{safe_filename(item_id)}.docx"
            build_zuarbeitsblatt_docx(modul, str(output_path))
            generated.append(str(output_path))

        except Exception as exc:
            print(f"SKIP {json_path}: {exc}", file=sys.stderr)

    print(f"Generated {len(generated)} DOCX files")
    for path in generated:
        print(path)

    if not generated:
        raise RuntimeError("No DOCX files were generated")


def set_cell_width(cell, width_cm):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.first_child_found_in("w:tcW")
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    # 1 cm is about 567 twips/dxa.
    tc_w.set(qn("w:w"), str(int(width_cm * 567)))
    tc_w.set(qn("w:type"), "dxa")


def set_cell_margins(cell, top=35, start=45, bottom=35, end=45):
    """
    Cell padding in twips. Small padding keeps the form compact but readable.
    """
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)

    for margin_name, value in {
        "top": top,
        "start": start,
        "bottom": bottom,
        "end": end,
    }.items():
        node = tc_mar.find(qn(f"w:{margin_name}"))
        if node is None:
            node = OxmlElement(f"w:{margin_name}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_table_borders(table, color="000000", size="4"):
    tbl_pr = table._tbl.tblPr
    borders = tbl_pr.first_child_found_in("w:tblBorders")
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tbl_pr.append(borders)
    for edge in ["top", "left", "bottom", "right", "insideH", "insideV"]:
        tag = "w:" + edge
        element = borders.find(qn(tag))
        if element is None:
            element = OxmlElement(tag)
            borders.append(element)
        element.set(qn("w:val"), "single")
        element.set(qn("w:sz"), size)
        element.set(qn("w:space"), "0")
        element.set(qn("w:color"), color)


def set_table_total_width(table, width_cm=PAGE_CONTENT_WIDTH_CM):
    tbl_pr = table._tbl.tblPr
    tbl_w = tbl_pr.first_child_found_in("w:tblW")
    if tbl_w is None:
        tbl_w = OxmlElement("w:tblW")
        tbl_pr.append(tbl_w)
    tbl_w.set(qn("w:w"), str(int(width_cm * 567)))
    tbl_w.set(qn("w:type"), "dxa")


def set_fixed_table_widths(table, widths_cm):
    """
    Force a Word table to use fixed column widths.
    Long text wraps inside the cell and the row height grows automatically.
    """
    table.autofit = False
    table.allow_autofit = False
    table.alignment = WD_TABLE_ALIGNMENT.CENTER

    tbl_pr = table._tbl.tblPr
    tbl_layout = tbl_pr.first_child_found_in("w:tblLayout")
    if tbl_layout is None:
        tbl_layout = OxmlElement("w:tblLayout")
        tbl_pr.append(tbl_layout)
    tbl_layout.set(qn("w:type"), "fixed")

    set_table_total_width(table, sum(widths_cm))

    for row in table.rows:
        row.height = None
        row.height_rule = WD_ROW_HEIGHT_RULE.AUTO
        for index, width_cm in enumerate(widths_cm):
            if index < len(row.cells):
                set_cell_width(row.cells[index], width_cm)
                set_cell_margins(row.cells[index])
                row.cells[index].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER


def allow_row_auto_height(table):
    """
    Make sure rows are allowed to grow if cell text wraps to multiple lines.
    """
    for row in table.rows:
        row.height = None
        row.height_rule = WD_ROW_HEIGHT_RULE.AUTO


def keep_table_together(table):
    """
    Prevent each row from splitting across pages where Word respects this setting.
    The table itself can still continue on the next page if it is too long.
    """
    for row in table.rows:
        tr_pr = row._tr.get_or_add_trPr()
        cant_split = tr_pr.find(qn("w:cantSplit"))
        if cant_split is None:
            tr_pr.append(OxmlElement("w:cantSplit"))


def format_table(table, widths_cm, borders=True):
    if borders:
        table.style = "Table Grid"
        set_table_borders(table)
    set_fixed_table_widths(table, widths_cm)
    allow_row_auto_height(table)
    keep_table_together(table)
    return table


def set_cell_text(cell, text="", bold=False, size=8, align=None):
    cell.text = ""
    paragraph = cell.paragraphs[0]
    if align is not None:
        paragraph.alignment = align
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.space_after = Pt(0)
    paragraph.paragraph_format.line_spacing = 1.0

    run = paragraph.add_run(str(text or ""))
    run.bold = bold
    run.font.name = "Arial"
    run.font.size = Pt(size)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    set_cell_margins(cell)
    return cell


def add_small_paragraph(document, text="", bold=False, align=None, space_after=2):
    paragraph = document.add_paragraph()
    if align is not None:
        paragraph.alignment = align
    paragraph.paragraph_format.space_after = Pt(space_after)
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.line_spacing = 1.0
    run = paragraph.add_run(text)
    run.bold = bold
    run.font.name = "Arial"
    run.font.size = Pt(8)
    return paragraph


def add_heading_line(document, text):
    paragraph = add_small_paragraph(document, text, bold=True, space_after=3)
    paragraph.runs[0].font.size = Pt(9)
    return paragraph


def get(data, path, default=""):
    """Small helper: get(data, 'modul.nummer')."""
    current = data or {}
    for part in path.split("."):
        if not isinstance(current, dict):
            return default
        current = current.get(part, default)
    return current if current is not None else default


def add_people_table(document, title, people=None, empty_rows=4):
    add_heading_line(document, title)

    people = people or []

    # Build one row per group
    table_rows = []

    for person in people:
        titel = person.get("titel", "")
        name = person.get("name", "")
        person_name = " ".join(x for x in [titel, name] if x).strip()

        gruppen = person.get("gruppen", [])

        if gruppen:
            for gruppe in gruppen:
                teilnehmerzahl = gruppe.get("teilnehmerzahl", "")
                hinweise = gruppe.get("hinweise", "")
                table_rows.append(
                    {
                        "person_name": person_name,
                        "gruppenBezeichnung": gruppe.get("gruppenBezeichnung", ""),
                        "hinweise": f"TN({teilnehmerzahl}) {hinweise}",
                    }
                )
        else:
            table_rows.append(
                {
                    "person_name": person_name,
                    "gruppenBezeichnung": "",
                    "hinweise": person.get("hinweise", ""),
                }
            )

    row_count = 1 + max(empty_rows, len(table_rows))

    table = document.add_table(rows=row_count, cols=3)
    widths = [7.5, 2.4, 9.9]
    format_table(table, widths)

    headers = [
        "F – Bereich / Titel, Name",
        "S – Gruppe",
        "Erläuterung",
    ]

    for i, header in enumerate(headers):
        set_cell_text(
            table.cell(0, i),
            header,
            bold=True,
            size=8,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )
        set_cell_shading(table.cell(0, i))

    for row_index in range(1, row_count):
        data_index = row_index - 1

        if data_index < len(table_rows):
            row_data = table_rows[data_index]

            set_cell_text(table.cell(row_index, 0), row_data["person_name"], size=8)
            set_cell_text(
                table.cell(row_index, 1), row_data["gruppenBezeichnung"], size=8
            )
            set_cell_text(table.cell(row_index, 2), row_data["hinweise"], size=8)
        else:
            set_cell_text(table.cell(row_index, 0), "", size=8)
            set_cell_text(table.cell(row_index, 1), "", size=8)
            set_cell_text(table.cell(row_index, 2), "", size=8)

    return table


def set_cell_border(cell, top=None, bottom=None, left=None, right=None):
    tc_pr = cell._tc.get_or_add_tcPr()

    tc_borders = tc_pr.first_child_found_in("w:tcBorders")
    if tc_borders is None:
        tc_borders = OxmlElement("w:tcBorders")
        tc_pr.append(tc_borders)

    borders = {
        "top": top,
        "bottom": bottom,
        "left": left,
        "right": right,
    }

    for edge, value in borders.items():
        tag = f"w:{edge}"
        element = tc_borders.find(qn(tag))

        if element is None:
            element = OxmlElement(tag)
            tc_borders.append(element)

        if value is None:
            element.set(qn("w:val"), "nil")
        else:
            element.set(qn("w:val"), value.get("val", "single"))
            element.set(qn("w:sz"), value.get("sz", "12"))
            element.set(qn("w:space"), value.get("space", "0"))
            element.set(qn("w:color"), value.get("color", "000000"))


def space(document):
    p = document.add_paragraph()
    p.paragraph_format.space_after = Pt(8)


def week_table_fill(wk, table):
    rows = wk.get("rows", []) if isinstance(wk, dict) else []

    week_keys = [
        "kw42",
        "kw43",
        "kw44",
        "kw45",
        "kw46",
        "kw47",
        "kw48",
        "kw49",
        "kw50",
        "kw51",
        "kw52",
        "kw01_53",
        "kw02_54",
        "kw03_55",
        "kw04_56",
        "kw05_57",
        "kw06_58",
    ]

    for row_index, row in enumerate(rows[:5]):
        for col_index, key in enumerate(week_keys):
            set_cell_text(
                table.cell(row_index + 1, col_index),
                row.get(key, ""),
                bold=True,
                size=8,
            )

        set_cell_text(
            table.cell(row_index + 1, 21),
            row.get("name", ""),
            bold=True,
            size=8,
        )


def build_zuarbeitsblatt_docx(data=None, output_path="Zuarbeitsblatt_empty.docx"):
    data = data or {}
    document = Document()

    section = document.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(0.4)
    section.bottom_margin = Cm(0.4)
    section.left_margin = Cm(0.8)
    section.right_margin = Cm(0.4)

    styles = document.styles
    styles["Normal"].font.name = "Arial"
    styles["Normal"].font.size = Pt(8)

    top = document.add_table(rows=1, cols=2)
    format_table(top, [9.9, 9.9], borders=False)
    set_cell_text(
        top.cell(0, 0),
        f"Abgabetermin bei DS: {get(data, 'termine.abgabe_ds', '01.06.2026')}",
        size=8,
    )
    set_cell_text(
        top.cell(0, 1), f"Eingang bei DS: {get(data, 'termine.eingang_ds', '')}", size=8
    )
    # add space
    p = document.add_paragraph()
    p.paragraph_format.space_after = Pt(8)

    header = document.add_table(rows=2, cols=3)
    format_table(header, [6.6, 6.6, 6.6], borders=False)

    # write your 6 texts here
    set_cell_text(
        header.cell(0, 0),
        "HTWK Leipzig",
        bold=True,
        size=9,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    set_cell_text(header.cell(1, 0), "DS", size=9, align=WD_ALIGN_PARAGRAPH.LEFT)

    set_cell_text(
        header.cell(0, 1),
        "Zuarbeit",
        bold=True,
        size=9,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    set_cell_text(
        header.cell(1, 1),
        "Stunden – Raumplanung",
        bold=True,
        size=11,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )

    set_cell_text(
        header.cell(0, 2),
        get(data, "semester", "Wintersemester 2026/27"),
        bold=True,
        size=9,
        align=WD_ALIGN_PARAGRAPH.RIGHT,
    )

    set_cell_text(
        header.cell(1, 2),
        "Präsenzplanung\n(ggf. mit digitalen Anteilen)",
        size=9,
        align=WD_ALIGN_PARAGRAPH.RIGHT,
    )

    # remove all borders first
    for row in range(2):
        for col in range(3):
            set_cell_border(
                header.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )

    outer = {"val": "single", "sz": "12", "color": "000000"}

    # draw border
    for row in range(2):
        for col in range(3):
            set_cell_border(
                header.cell(row, col),
                top=outer if row == 0 else None,
                bottom=outer if row == 1 else None,
                left=outer if col == 0 else None,
                right=outer if col == 2 else None,
            )
    # add space
    space(document)

    sem_planweek = document.add_table(rows=1, cols=2)
    format_table(sem_planweek, [6.6, 13.2], borders=False)
    set_cell_text(
        sem_planweek.cell(0, 0),
        f"{get(data, 'semester', 'Wintersemester 2026/27')}:",
        size=8,
    )
    set_cell_text(
        sem_planweek.cell(0, 1),
        " Planungswochen 42 – 58 = Kalenderwochen 42 – 53 + 01 – 05 \nKW41: Einführungsveranstaltungen; PW58 Blockwoche",
        size=8,
    )

    space(document)

    meta = document.add_table(rows=2, cols=4)
    format_table(meta, [4.95, 4.95, 4.95, 4.95])
    labels = ["Fakultät", "Studiengang", "Fachsemester", "Gruppen"]
    values = [
        get(data, "fakultaet"),
        get(data, "studiengang"),
        get(data, "fs"),
        get(data, "gruppen"),
    ]
    for i, label in enumerate(labels):
        set_cell_text(
            meta.cell(0, i), values[i], size=8, align=WD_ALIGN_PARAGRAPH.CENTER
        )
        set_cell_text(
            meta.cell(1, i), label, bold=True, size=8, align=WD_ALIGN_PARAGRAPH.CENTER
        )
    # remove borders
    for col in range(4):
        for row in range(2):
            set_cell_border(
                meta.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )

    for row in range(2):
        for col in range(4):
            set_cell_border(
                meta.cell(row, col),
                top=outer if row == 1 else None,
                bottom=outer if row == 0 else None,
                left=None,
                right=None,
            )

    space(document)

    mod = document.add_table(rows=2, cols=2)

    set_cell_text(mod.cell(0, 0), get(data, "modulnr"), size=10)
    set_cell_text(
        mod.cell(1, 0),
        "Nummer und Bezeichnung des Moduls",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    set_cell_text(mod.cell(0, 1), get(data, "modulname"), size=10)

    for col in range(2):
        for row in range(2):
            set_cell_border(
                mod.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )
    for row in range(2):
        for col in range(2):
            set_cell_border(
                mod.cell(row, col),
                top=outer if row == 1 else None,
                bottom=outer if row == 0 else None,
                left=None,
                right=None,
            )

    space(document)

    part_mod = document.add_table(rows=2, cols=2)
    set_cell_text(part_mod.cell(0, 0), get(data, "modulnr"), size=10)
    set_cell_text(
        part_mod.cell(1, 0),
        "Nummer und Bezeichnung der Lehrveranstaltung/ des Teilmoduls",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    set_cell_text(part_mod.cell(0, 1), get(data, "modulname"), size=10)

    for col in range(2):
        for row in range(2):
            set_cell_border(
                part_mod.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )

    for row in range(2):
        for col in range(2):
            set_cell_border(
                part_mod.cell(row, col),
                top=outer if row == 1 else None,
                bottom=outer if row == 0 else None,
                left=None,
                right=None,
            )
    space(document)

    sws = document.add_table(rows=5, cols=4)
    format_table(sws, [4.2, 5.2, 5.2, 5.2])
    gesamt_sws = sum(
        int(x or 0)
        for x in [
            get(data, "swsVorlesung", 0),
            get(data, "swsSeminar", 0),
            get(data, "swsPraktikum", 0),
        ]
    )
    sws.cell(0, 0).merge(sws.cell(0, 3))
    set_cell_text(
        sws.cell(0, 0),
        f"Gesamt SWS  (bezogen auf einen Beispiel - Studenten): {gesamt_sws}",
        bold=True,
        size=8,
    )
    set_cell_text(
        sws.cell(1, 1), "Vorlesung", bold=True, size=8, align=WD_ALIGN_PARAGRAPH.CENTER
    )
    set_cell_text(sws.cell(3, 2), f"{get(data, 'raumV')}\n", size=8)
    set_cell_text(
        sws.cell(1, 2), "Seminar", bold=True, size=8, align=WD_ALIGN_PARAGRAPH.CENTER
    )
    set_cell_text(
        sws.cell(1, 3), "Praktikum", bold=True, size=8, align=WD_ALIGN_PARAGRAPH.CENTER
    )
    set_cell_text(sws.cell(2, 0), "davon SWS", bold=True, size=8)
    set_cell_text(sws.cell(2, 1), get(data, "swsVorlesung"), size=8)
    set_cell_text(sws.cell(2, 2), get(data, "swsSeminar"), size=8)
    set_cell_text(sws.cell(2, 3), get(data, "swsPraktikum"), size=8)

    set_cell_text(sws.cell(3, 0), "Raumanforderung", bold=True, size=8)
    set_cell_text(
        sws.cell(4, 0), "Technikanforderung\n(Campus – Bereich)", bold=True, size=8
    )
    set_cell_text(sws.cell(3, 1), get(data, "raumV"), size=8)
    set_cell_text(sws.cell(4, 1), get(data, "technikV"), size=8)

    set_cell_text(sws.cell(3, 2), get(data, "raumS"), size=8)
    set_cell_text(sws.cell(4, 2), get(data, "technikS"), size=8)

    set_cell_text(sws.cell(3, 3), get(data, "raumP"), size=8)
    set_cell_text(sws.cell(4, 3), get(data, "technikP"), size=8)

    space(document)

    add_small_paragraph(
        document,
        "Hinweis: 1 SWS = 1 WS (Wochenstunde: 45 min) in jeder Woche des Semesters; geplant werden nur Lehreinheiten: 1 LE=2 WS=90 min",
        bold=True,
    )

    space(document)

    add_small_paragraph(
        document,
        "Sind keine weiteren Erläuterungen vorhanden, wird für den Charakter der LV Präsenz angenommen. Weitere Möglichkeiten: digital asynchron, digital asynchron mit zeitlicher Begrenzung, digital synchron.",
    )
    space(document)

    add_people_table(document, "Lesende:", get(data, "lesende", []), empty_rows=4)
    add_small_paragraph(
        document,
        "Geben Sie bitte an, welche Gruppen gemeinsam an einer Vorlesung teilnehmen oder ob für jede Gruppe einzeln gelesen wird.",
    )
    add_small_paragraph(
        document,
        "Bei mehreren Lesenden bitte die Art der Teilung erläutern: inhaltliche Teilung oder quantitative Teilung.",
    )
    space(document)

    add_people_table(
        document, "Seminarleiter:", get(data, "seminarleiter", []), empty_rows=4
    )
    add_small_paragraph(
        document,
        "Bitte geben Sie an, ob die Seminare mit einzelnen Seminargruppen, mehreren Gruppen gemeinsam oder in anderen Varianten durchgeführt werden.",
    )
    space(document)

    add_people_table(
        document,
        "Praktikumsverantwortliche:",
        get(data, "praktikumsleiter", []),
        empty_rows=4,
    )

    space(document)
    space(document)
    add_small_paragraph(
        document,
        "Bitte geben Sie die Art der Praktikumsdurchführung an, eventuelle Teilnehmerzahlen je Veranstaltung, Staffelung der Praktika usw.",
    )
    space(document)

    add_heading_line(
        document,
        "Wünsche zur Planung dieser Lehrveranstaltung in den umseitig angegebenen Gruppen:",
    )

    space(document)
    add_small_paragraph(
        document,
        "Weichen die Lehrveranstaltungen vom allgemeinen Rhythmus ab, geben Sie konkrete Kalenderwochen zu Veranstaltungen bzw. Dozenten an.",
    )

    wishes = [
        "gleichmäßige Verteilung von Vorlesungen und Seminaren auf gerade und ungerade Wochen",
        "Vorlesungen in der einen und Seminare in der anderen Woche",
        "Blockplanung (2 x 90 min hintereinander) von Vorlesungen, Seminaren oder Praktika einer Seminargruppe",
        "keine Blockplanung in einer Seminargruppe",
        "Vorlesung zwingend vor Seminar",
    ]

    space(document)

    wish_table = document.add_table(rows=len(wishes), cols=2)
    format_table(wish_table, [1.0, 18.8])

    selected_wishes = get(data, "planungshinweise", [])

    for i, wish in enumerate(wishes):
        if isinstance(selected_wishes, list):
            checked = bool(selected_wishes[i]) if i < len(selected_wishes) else False
        else:
            checked = wish in str(selected_wishes)

        set_cell_text(
            wish_table.cell(i, 0),
            "☒" if checked else "☐",
            size=10,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )
        set_cell_text(wish_table.cell(i, 1), wish, size=8)

    weeks = [
        "42.",
        "43.",
        "44.",
        "45.",
        "46.",
        "47.",
        "48.",
        "49.",
        "50.",
        "51.",
        "52.",
        "01.",
        "02.",
        "03.",
        "04.",
        "05.",
        "06.",
        "07.",
        "08.",
        "09.",
        "13.",
        "Name",
    ]
    week_widths = [0.78] * (len(weeks) - 1) + [3.42]
    space(document)
    week_table = document.add_table(rows=6, cols=len(weeks))
    format_table(week_table, week_widths)
    for c, week in enumerate(weeks):
        set_cell_text(
            week_table.cell(0, c),
            week,
            bold=True,
            size=6,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )
    for r in range(1, 6):
        for c in range(len(weeks)):
            set_cell_text(week_table.cell(r, c), "", size=6)
    merged_cell_table = week_table.cell(1, 17).merge(week_table.cell(5, 20))
    set_cell_text(
        merged_cell_table,
        "Prüfung",
        bold=True,
        size=12,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    week_table_fill(get(data, "wochenraster", {"rows": []}), week_table)

    add_small_paragraph(document, "FTU = Feiertagsunterbrechung")

    space(document)

    add_small_paragraph(
        document,
        "Termin der Rückgabe an die Fakultät: ________________________________",
    )
    space(document)
    space(document)

    sig = document.add_table(rows=3, cols=3)
    format_table(sig, [6.6, 6.6, 6.6])
    set_cell_text(
        sig.cell(1, 0), "Datum, Unterschrift", size=8, align=WD_ALIGN_PARAGRAPH.LEFT
    )
    set_cell_text(sig.cell(0, 1), "", size=8)
    set_cell_text(
        sig.cell(2, 0),
        "Verantwortliche/r Professor/in",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    set_cell_text(sig.cell(1, 1), "", size=8)

    set_cell_text(
        sig.cell(1, 2), "Datum, Unterschrift", size=8, align=WD_ALIGN_PARAGRAPH.LEFT
    )
    set_cell_text(
        sig.cell(2, 2),
        "Dekan/in der Fakultät",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    for col in range(3):
        for row in range(3):
            set_cell_border(
                sig.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )
    for row in range(3):
        for col in range(3):
            set_cell_border(
                sig.cell(row, col),
                top=outer if row == 1 and col in [0, 2] else None,
                bottom=None,
                left=None,
                right=None,
            )

    space(document)
    space(document)

    add_small_paragraph(
        document,
        "Bei Dienstleistung zusätzlich von der bedienenden Fakultät / dem bedienenden Bereich:",
    )
    space(document)

    sig2 = document.add_table(rows=3, cols=1)

    format_table(sig2, [6.6])
    set_cell_text(
        sig2.cell(1, 0), "Datum, Unterschrift", size=8, align=WD_ALIGN_PARAGRAPH.LEFT
    )
    set_cell_text(
        sig2.cell(2, 0),
        "Dekan/in der Fakultät / Leiter/in Bereich",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    sig2.alignment = WD_TABLE_ALIGNMENT.LEFT

    for row in range(3):
        set_cell_border(
            sig2.cell(row, 0),
            top=None,
            bottom=None,
            left=None,
            right=None,
        )
    for row in range(3):
        set_cell_border(
            sig2.cell(row, 0),
            top=outer if row == 1 else None,
            bottom=None,
            left=None,
            right=None,
        )

    document.save(output_path)
    return output_path


if __name__ == "__main__":
    input_dir = sys.argv[1] if len(sys.argv) > 1 else "data/Zuarbeit"
    output_dir = sys.argv[2] if len(sys.argv) > 2 else "generated_docx"

    generate_existing_zuarbeitsblaetter(input_dir, output_dir)
