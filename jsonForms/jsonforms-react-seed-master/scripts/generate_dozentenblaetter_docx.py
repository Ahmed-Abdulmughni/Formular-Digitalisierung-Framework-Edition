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

PAGE_CONTENT_WIDTH_CM = 19.8
outer = {"val": "single", "sz": "12", "color": "000000"}


def get(data, path, default=""):
    current = data or {}
    for part in path.split("."):
        if not isinstance(current, dict):
            return default
        current = current.get(part, default)
    return current if current is not None else default


def set_cell_shading(cell, fill="D9EAF7"):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)


def set_cell_width(cell, width_cm):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.first_child_found_in("w:tcW")
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    tc_w.set(qn("w:w"), str(int(width_cm * 567)))
    tc_w.set(qn("w:type"), "dxa")


def set_cell_margins(cell, top=35, start=45, bottom=35, end=45):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for name, value in {
        "top": top,
        "start": start,
        "bottom": bottom,
        "end": end,
    }.items():
        node = tc_mar.find(qn(f"w:{name}"))
        if node is None:
            node = OxmlElement(f"w:{name}")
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
        element = borders.find(qn("w:" + edge))
        if element is None:
            element = OxmlElement("w:" + edge)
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


def set_fixed_table_widths(table, widths_cm, align=WD_TABLE_ALIGNMENT.LEFT):
    table.autofit = False
    table.allow_autofit = False
    table.alignment = align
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
        for i, width in enumerate(widths_cm):
            if i < len(row.cells):
                set_cell_width(row.cells[i], width)
                set_cell_margins(row.cells[i])
                row.cells[i].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER


def keep_table_together(table):
    for row in table.rows:
        tr_pr = row._tr.get_or_add_trPr()
        if tr_pr.find(qn("w:cantSplit")) is None:
            tr_pr.append(OxmlElement("w:cantSplit"))


def format_table(table, widths_cm, borders=True):
    if borders:
        table.style = "Table Grid"
        set_table_borders(table)
    set_fixed_table_widths(table, widths_cm)
    keep_table_together(table)
    return table


def set_cell_text(cell, text="", bold=False, size=8, align=None):
    cell.text = ""
    p = cell.paragraphs[0]
    if align is not None:
        p.alignment = align
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = 1.0
    run = p.add_run(str(text or ""))
    run.bold = bold
    run.font.name = "Arial"
    run.font.size = Pt(size)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    set_cell_margins(cell)
    return cell


def add_small_paragraph(
    document, text="", bold=False, align=None, space_after=2, size=8
):
    p = document.add_paragraph()
    if align is not None:
        p.alignment = align
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.0
    run = p.add_run(text)
    run.bold = bold
    run.font.name = "Arial"
    run.font.size = Pt(size)
    return p


def add_heading_line(document, text):
    return add_small_paragraph(document, text, bold=True, space_after=3, size=9)


def space(document, pt=8):
    p = document.add_paragraph()
    p.paragraph_format.space_after = Pt(pt)
    p.paragraph_format.space_before = Pt(0)


def checkbox(selected=False):
    return "☒" if selected else "☐"


def setup_document():
    document = Document()
    section = document.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(0.4)
    section.bottom_margin = Cm(0.4)
    section.left_margin = Cm(0.8)
    section.right_margin = Cm(0.4)
    document.styles["Normal"].font.name = "Arial"
    document.styles["Normal"].font.size = Pt(8)
    return document


def add_dozenten_header(document, data):
    space(document)
    dozent = get(data, "dozent", {})
    top = document.add_table(rows=1, cols=2)
    format_table(top, [9.9, 9.9], borders=False)
    set_cell_text(
        top.cell(0, 0),
        f"Abgabetermin an DS: {get(data, 'termine.abgabe_ds', '01.06.2026')}",
        size=8,
    )
    set_cell_text(
        top.cell(0, 1),
        f"Eingegangen bei DS: {get(data, 'termine.eingang_ds', '')}",
        size=10,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    space(document)

    header = document.add_table(rows=3, cols=3)
    format_table(header, [6.6, 6.6, 6.6], borders=False)
    set_cell_text(header.cell(0, 0), "HTWK Leipzig", bold=True, size=9)
    set_cell_text(header.cell(2, 0), "DS", size=9)
    set_cell_text(
        header.cell(1, 1),
        "Dozentenblatt",
        bold=True,
        size=14,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    set_cell_text(header.cell(1, 2), "", size=9, align=WD_ALIGN_PARAGRAPH.CENTER)
    set_cell_text(
        header.cell(0, 2),
        get(data, "semester", "Wintersemester 2026/27"),
        bold=True,
        size=9,
        align=WD_ALIGN_PARAGRAPH.RIGHT,
    )
    set_cell_text(
        header.cell(2, 2),
        "Präsenzplanung\n(ggf. mit digitalen Anteilen)",
        size=9,
        align=WD_ALIGN_PARAGRAPH.RIGHT,
    )

    for col in range(3):
        for row in range(3):
            set_cell_border(
                header.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )

    for row in range(3):
        for col in range(3):
            set_cell_border(
                header.cell(row, col),
                top=outer if row == 0 else None,
                bottom=outer if row == 2 else None,
                left=outer if col == 0 else None,
                right=outer if col == 2 else None,
            )
    add_small_paragraph(
        document,
        "Jeder Lehrende füllt bitte nur ein Dozentenblatt aus!",
        bold=True,
        size=11,
        align=WD_ALIGN_PARAGRAPH.LEFT,
        space_after=5,
    )
    space(document)
    space(document)


def add_person_block(document, data):
    dozent = get(data, "dozent", {})
    t = document.add_table(rows=2, cols=3)
    format_table(t, [5.0, 5.0, 9.8])
    values = [
        dozent.get("titel", ""),
        dozent.get("vorname", ""),
        dozent.get("nachname", ""),
    ]
    labels = ["Titel", "Vorname", "Name"]
    for c in range(3):
        set_cell_text(t.cell(0, c), values[c], size=8, align=WD_ALIGN_PARAGRAPH.CENTER)
        set_cell_text(
            t.cell(1, c), labels[c], bold=True, size=8, align=WD_ALIGN_PARAGRAPH.CENTER
        )
    for col in range(3):
        for row in range(2):
            set_cell_border(
                t.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )

    for col in range(3):
        for row in range(2):
            set_cell_border(
                t.cell(row, col),
                top=outer if row == 1 else None,
                bottom=None,
                left=None,
                right=None,
            )
    space(document, 5)

    faculties = [
        "FAS",
        "FB",
        "FDIT",
        "FIM",
        "FING",
        "FWW",
        "HSZ",
        "MNZ",
        "Gast",
        "HonProf",
    ]

    selected = get(data, "dozent.fakultaet", "")

    table = document.add_table(rows=2, cols=13)

    format_table(table, [1.5] * 13, borders=False)

    merged_cell = table.cell(0, 0).merge(table.cell(1, 2))
    set_cell_text(merged_cell, "Fakultät/Bereich", bold=True)

    for col, faculty in enumerate(faculties):
        checkbox = "☒" if faculty == selected else "☐"

        set_cell_text(
            table.cell(0, col + 3),
            checkbox,
            size=10,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )

        set_cell_text(
            table.cell(1, col + 3),
            faculty,
            size=10,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )
    space(document)
    arbeitszeit = document.add_table(rows=1, cols=3)
    space(document)
    email = document.add_table(rows=1, cols=3)
    space(document)
    telefon = document.add_table(rows=1, cols=3)
    space(document)
    format_table(arbeitszeit, [6.6, 6.6, 6.6])
    format_table(email, [6.6, 6.6, 6.6])
    format_table(telefon, [6.6, 6.6, 6.6])

    for col in range(3):
        set_cell_border(
            arbeitszeit.cell(0, col),
            top=None,
            bottom=None,
            left=None,
            right=None,
        )
    for col in range(3):
        set_cell_border(
            email.cell(0, col),
            top=None,
            bottom=None,
            left=None,
            right=None,
        )
    for col in range(3):
        set_cell_border(
            email.cell(0, col),
            top=None,
            bottom=outer if col != 0 else None,
            left=None,
            right=None,
        )
    for col in range(3):
        set_cell_border(
            telefon.cell(0, col),
            top=None,
            bottom=None,
            left=None,
            right=None,
        )
    for col in range(3):
        set_cell_border(
            telefon.cell(0, col),
            top=None,
            bottom=outer if col != 0 else None,
            left=None,
            right=None,
        )
    merged_cell_email = email.cell(0, 1).merge(email.cell(0, 2))
    merged_cell_telefon = telefon.cell(0, 1).merge(telefon.cell(0, 2))
    set_cell_text(
        arbeitszeit.cell(0, 0),
        "Arbeitszeit (Pflichtangabe, außer Gast)",
        bold=True,
        size=8,
    )
    checkbox = "☒" if faculty == selected else "☐"
    set_cell_text(
        arbeitszeit.cell(0, 1),
        f"{'☒' if (dozent.get('arbeitszeit') == 'Vollzeit') else '☐'} Vollzeit",
        size=8,
    )
    set_cell_text(
        arbeitszeit.cell(0, 2),
        f"{'☒' if (dozent.get('arbeitszeit') == 'Teilzeit') else '☐'} Teilzeit",
        size=8,
    )

    set_cell_text(email.cell(0, 0), "E-Mailadresse (Pflichtangabe):", bold=True, size=8)
    set_cell_text(merged_cell_email, dozent.get("email", ""), size=8)
    set_cell_text(
        telefon.cell(0, 0),
        "Telefonisch erreichbar unter (optional):",
        bold=True,
        size=8,
    )
    set_cell_text(merged_cell_telefon, dozent.get("telefon", ""), size=8)
    space(document)


def add_lehrveranstaltungen_table(document, data, empty_rows=12):
    space(document)
    add_heading_line(
        document,
        "Bitte geben Sie in der Tabelle Ihre Einsätze (auch Bedienfunktionen) an!",
    )
    add_heading_line(document, "Durchzuführende Lehrveranstaltungen")
    space(document)
    rows = get(data, "dozent.lehrveranstaltung", []) or []
    table = document.add_table(len(rows) + 3, cols=12)
    widths = [1.0, 1.2, 1.5, 1.0, 3.0, 2.0, 3.0, 1.0, 1.0, 1.0, 1.1, 3]
    format_table(table, widths)

    headers = [
        "lfd.\n\n",
        "Fak",
        "Stg.",
        "FS",
        "Gruppen",
        "Modulnr./\n\n",
        "Modulname\n\n",
        "V",
        "S",
        "P",
        "Digital ",
        "Bemerkung",
    ]
    for c, h in enumerate(headers):
        set_cell_text(
            table.cell(0, c), h, bold=True, size=6, align=WD_ALIGN_PARAGRAPH.CENTER
        )
        set_cell_shading(table.cell(0, c))
    table.cell(0, 7).merge(table.cell(0, 9))
    set_cell_text(
        table.cell(0, 7),
        "Reale SWS\n(Präsenz)",
        bold=True,
        size=6,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    for c, h in enumerate(["Nr.", "", "", "", "", "LE", "(Kürzel)", "V", "S", "P", ""]):
        set_cell_text(
            table.cell(1, c), h, bold=True, size=6, align=WD_ALIGN_PARAGRAPH.CENTER
        )

    for r in range(2, len(rows) + 2):
        item = rows[r - 2]
        values = [
            item.get("nummer", ""),
            item.get("fakultaet", ""),
            item.get("studiengang", ""),
            item.get("fs", ""),
            item.get("gruppen", ""),
            item.get("modulnr", ""),
            item.get("modulname", ""),
            item.get("swsVorlesung", ""),
            item.get("swsSeminar", ""),
            item.get("swsPraktikum", ""),
            item.get("digital", ""),
            item.get("bemerkung", ""),
        ]
        for c, value in enumerate(values):
            set_cell_text(
                table.cell(r, c), value, size=6, align=WD_ALIGN_PARAGRAPH.CENTER
            )


def add_info_texts(document):
    space(document, 4)
    add_small_paragraph(
        document, "Reale SWS = tatsächlich zu realisierende SWS", bold=True
    )
    add_small_paragraph(
        document,
        "\tBeispiel: 2 SWS Seminar für 5 SG BIB einzeln durchgeführt ergibt 10 zu realisierende SWS\n",
        size=7,
    )
    add_small_paragraph(
        document,
        "Zu jedem aufgeführten Modul/Teilmodul muss ein Zuarbeitsbogen ausgefüllt werden.",
        bold=True,
        size=7,
    )
    add_small_paragraph(
        document,
        "Mehrere an einem Teilmodul beteiligte Dozenten füllen bitte einen gemeinsamen Zuarbeitsbogen aus!",
        bold=True,
        size=7,
    )
    space(document)
    add_heading_line(document, "Hinweise zum Stundenplan:")
    add_small_paragraph(
        document,
        "- Wahlobligatorische Veranstaltungen werden in der ersten Planungsrunde geplant, wenn die Zahl der teilnehmenden Studenten vorliegt und größer als 9 ist.",
        size=7,
    )
    add_small_paragraph(
        document,
        "- Da Doppelplanung der Dozenten nicht möglich ist, ist es notwendig, die Lehrkraft zu benennen, die die Lehrveranstaltung wirklich durchführt.",
        size=7,
    )
    space(document)
    add_heading_line(
        document,
        "Lehrformen: Präsenz (mit digitalen Anteilen, wenn didaktisch vorteilhaft)",
    )
    add_small_paragraph(
        document,
        "- Regelfall: Präsenz\n- Digital synchron\n- Digital asynchron",
        size=7,
    )
    space(document)


def add_semester_notes(document, data):
    dozent = get(data, "dozent", {})
    space(document)
    add_small_paragraph(
        document,
        "Nach Möglichkeit ist folgender Dozenten-/Forschungstag einzuplanen: (nur bei Vollzeit angeben!)",
        bold=True,
        size=7,
    )
    space(document)
    add_small_paragraph(
        document,
        "Notwendige Sperrzeiten sind: (nur bei Gästen und Teilzeit!)",
        bold=True,
        size=7,
    )
    notes = document.add_table(rows=3, cols=2)
    format_table(notes, [9.9, 9.9])
    set_cell_text(
        notes.cell(0, 0),
        "Bei Bedarf vom Dozenten auszufüllen",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    set_cell_text(
        notes.cell(0, 1),
        "Nur vom Dekanat / Studienamt auszufüllen!",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    set_cell_text(
        notes.cell(1, 0),
        "Wichtige Hinweise zur Semesterplanung:",
        size=8,
    )
    set_cell_text(notes.cell(1, 1), "Hinweise bei Rückgabe an den Dozenten:", size=8)
    set_cell_text(notes.cell(2, 0), dozent.get("dozentHinweise", ""), size=8)


def add_anlage_header(document, data):
    document.add_page_break()
    dozent = get(data, "dozent", {})
    header = document.add_table(rows=1, cols=3)
    format_table(header, [6.6, 6.6, 6.6], borders=False)
    set_cell_text(header.cell(0, 0), "HTWK Leipzig\n\nDS", bold=True, size=9)
    set_cell_text(
        header.cell(0, 1),
        "Anlage 1 zum Dozentenblatt",
        bold=True,
        size=12,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    set_cell_text(
        header.cell(0, 2),
        get(data, "semester\n", "Wintersemester 2026/27\n"),
        bold=True,
        size=9,
        align=WD_ALIGN_PARAGRAPH.RIGHT,
    )
    for col in range(3):
        set_cell_border(
            header.cell(0, col),
            top=None,
            bottom=None,
            left=None,
            right=None,
        )

    for col in range(3):
        set_cell_border(
            header.cell(0, col),
            top=outer,
            bottom=outer,
            left=outer if col == 0 else None,
            right=outer if col == 2 else None,
        )
    space(document)
    t = document.add_table(rows=2, cols=3)
    format_table(t, [5.0, 5.0, 9.8])
    for c, value in enumerate(
        [dozent.get("titel", ""), dozent.get("vorname", ""), dozent.get("nachname", "")]
    ):
        set_cell_text(t.cell(0, c), value, size=8, align=WD_ALIGN_PARAGRAPH.CENTER)
    for c, label in enumerate(["Titel", "Vorname", "Name"]):
        set_cell_text(
            t.cell(1, c), label, bold=True, size=8, align=WD_ALIGN_PARAGRAPH.CENTER
        )
    for col in range(3):
        for row in range(2):
            set_cell_border(
                t.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )

    for col in range(3):
        for row in range(2):
            set_cell_border(
                t.cell(row, col),
                top=outer if row == 1 else None,
                bottom=None,
                left=None,
                right=None,
            )
    space(document)


def add_time_table(document, title, rows, value_header):
    add_heading_line(document, title)
    row_count = 2 + max(3, len(rows or []))
    table = document.add_table(rows=row_count, cols=4)
    format_table(table, [3.2, 4.0, 4.0, 8.6])
    set_cell_text(
        table.cell(0, 0),
        "Zeitangabe",
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    table.cell(0, 0).merge(table.cell(0, 2))
    set_cell_text(
        table.cell(0, 3),
        value_header,
        bold=True,
        size=8,
        align=WD_ALIGN_PARAGRAPH.CENTER,
    )
    headers = [
        "Wochen\naw/gw/uw",
        "Wochentag\nMo/Di/Mi/Do/Fr",
        "Uhrzeit\nAb/Bis",
        value_header,
    ]
    for c, h in enumerate(headers):
        set_cell_text(
            table.cell(1, c), h, bold=True, size=7, align=WD_ALIGN_PARAGRAPH.CENTER
        )
    for r in range(2, row_count):
        item = rows[r - 2] if r - 2 < len(rows or []) else {}
        values = [
            item.get("wochen", ""),
            item.get("wochentag", ""),
            item.get("uhrzeit", ""),
            item.get("anmerkung", item.get("begruendung", "")),
        ]
        for c, value in enumerate(values):
            set_cell_text(table.cell(r, c), value, size=8)


def find_forschungstag_row(rows, row_name):
    for row in rows:
        if row.get("row") == row_name:
            return row
    return {}


def has_mark(row_data, day, mark):
    return str(row_data.get(day, "")).strip().upper() == mark


def add_day_preferences(document, data):
    dozent = get(data, "dozent", {})
    rows = dozent.get("dozentenForschungstag", [])
    if not isinstance(rows, list):
        rows = []

    tag_ist_egal = find_forschungstag_row(rows, "tag_ist_egal")
    auswahl = find_forschungstag_row(rows, "auswahl")
    aber_nicht = find_forschungstag_row(rows, "aber_nicht")

    add_heading_line(
        document,
        "Nach Möglichkeit ist folgender Dozenten-/Forschungstag einzuplanen: (nur bei Vollzeit angeben!)",
    )

    days = ["Tag ist egal", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"]

    table = document.add_table(rows=3, cols=len(days))
    format_table(table, [3.3] * 6)

    # Header row
    for c, day in enumerate(days):
        set_cell_text(
            table.cell(0, c),
            day,
            bold=True,
            size=8,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )

    set_cell_shading(table.cell(0, 0), fill="2F3F1F")
    # Row 1: selection row
    for c, day in enumerate(days):
        if c == 0:
            value = str(tag_ist_egal.get("value", "")).strip().upper()
            d_checked = value == "D"
            f_checked = value == "F"
        else:
            d_checked = has_mark(auswahl, day, "D")
            f_checked = has_mark(auswahl, day, "F")

        set_cell_text(
            table.cell(1, c),
            f"{checkbox(d_checked)} D    {checkbox(f_checked)} F",
            size=8,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )
    set_cell_shading(table.cell(1, 0), fill="2F3F1F")

    # Row 2: aber nicht
    for c, day in enumerate(days):
        if c == 0:
            set_cell_text(
                table.cell(2, c),
                "aber nicht:",
                bold=True,
                size=8,
                align=WD_ALIGN_PARAGRAPH.CENTER,
            )
            set_cell_shading(table.cell(2, c), fill="2F3F1F")
            continue

        d_checked = has_mark(aber_nicht, day, "D")
        f_checked = has_mark(aber_nicht, day, "F")

        set_cell_text(
            table.cell(2, c),
            f"{checkbox(d_checked)} D    {checkbox(f_checked)} F",
            size=8,
            align=WD_ALIGN_PARAGRAPH.CENTER,
        )
        set_cell_shading(table.cell(2, c), fill="2F3F1F")

    add_small_paragraph(
        document,
        "Hinweis: D – Dozententag; F – Forschungstag  --> jeweils nur einmal auswählen!",
        bold=True,
        size=7,
    )


def add_signature(document, data):
    dozent = get(data, "dozent", {})
    space(document)
    sig = document.add_table(rows=2, cols=3)
    format_table(sig, [6.6, 6.6, 6.6])
    (
        set_cell_text(
            sig.cell(0, 0),
            f"den {dozent.get('datumUnterschrift', '')} - {dozent.get('datumUnterschrift', '')}",
            size=8,
            align=WD_ALIGN_PARAGRAPH.LEFT,
        ),
    )
    set_cell_text(
        sig.cell(1, 0),
        "Datum,Unterschrift\nVerantwortliche/r Professor/in",
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )

    set_cell_text(
        sig.cell(0, 2),
        dozent.get("dekanUnterschrift", ""),
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    set_cell_text(
        sig.cell(1, 2),
        "Datum,Unterschrift\nDekan/in der Fakultäte",
        size=8,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    for col in range(3):
        for row in range(2):
            set_cell_border(
                sig.cell(row, col),
                top=None,
                bottom=None,
                left=None,
                right=None,
            )

    for row in range(2):
        for col in range(3):
            set_cell_border(
                sig.cell(row, col),
                top=outer if (row == 1 and (col == 0 or col == 2)) else None,
                bottom=None,
                left=None,
                right=None,
            )
    space(document)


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


def build_dozentenblatt_docx(data=None, output_path=None):
    data = data or {}
    if output_path is None:
        output_path = f"{get(data, 'id', 'dozentenblatt')}.docx"
    document = setup_document()
    add_dozenten_header(document, data)
    add_person_block(document, data)
    add_lehrveranstaltungen_table(document, data)
    add_info_texts(document)
    add_semester_notes(document, data)
    add_anlage_header(document, data)
    add_time_table(
        document,
        "Regelmäßig mögliche Einsatzzeiten für externe Dozenten sind:",
        get(data, "dozent.einsatzzeit", []),
        "Anmerkung",
    )
    space(document)
    add_time_table(
        document,
        "Notwendige regelmäßige Sperrzeiten für interne Dozenten sind:",
        get(data, "dozent.sperrzeit", []),
        "Begründung",
    )
    space(document)
    add_day_preferences(document, data)
    add_signature(document, data)
    document.save(output_path)
    return output_path


def safe_filename(value):
    value = str(value or "dozentenblatt").strip()

    value = re.sub(r"[^a-zA-Z0-9_.-]+", "_", value)

    return value or "dozentenblatt"


def generate_existing_dozentenblaetter(input_dir, output_dir):
    input_path = Path(input_dir)

    output_path = Path(output_dir)

    output_path.mkdir(parents=True, exist_ok=True)

    generated = 0

    for json_file in sorted(input_path.glob("*.json")):
        with json_file.open("r", encoding="utf-8") as f:
            item = json.load(f)

        item_id = safe_filename(item.get("id") or json_file.stem)

        docx_path = output_path / f"{item_id}.docx"

        build_dozentenblatt_docx(item, str(docx_path))

        generated += 1

    if generated == 0:
        raise RuntimeError("No DOCX files were generated")

    print(f"Generated {generated} Dozentenblatt DOCX files")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise RuntimeError(
            "Usage: python generate_dozentenblaetter_docx.py <input_dir> <output_dir>"
        )

    generate_existing_dozentenblaetter(sys.argv[1], sys.argv[2])
