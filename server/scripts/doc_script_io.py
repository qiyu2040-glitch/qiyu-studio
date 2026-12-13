#!/usr/bin/env python3
"""
Qiyu Studio — Universal Script & Storyboard Document Importer / Exporter
Supports:
  Import: .xlsx, .xls, .csv, .docx, .pdf, .txt, .md
          (Automatically detects structured storyboard tables vs prose scripts!)
  Export: .xlsx (formatted crew storyboard), .docx (formatted Word script), .pdf (Microsoft YaHei Chinese PDF)
"""
import csv
import io
import json
import os
import re
import sys
import uuid

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")

HEADER_ALIASES = {
    "shotNumber": ["镜号", "镜头号", "序号", "编号", "场号", "shot", "shot#", "no", "no.", "#", "index"],
    "arc": ["场次", "阶段", "剧情", "幕", "情绪", "章节", "scene", "arc", "act", "beat"],
    "scale": ["景别", "画幅", "构图", "shot size", "scale", "framing"],
    "camera": ["运镜", "机位", "镜头运动", "推拉摇移", "camera", "movement", "motion"],
    "visual": ["画面", "画面描述", "视觉", "内容", "镜头内容", "画面内容", "分镜描述", "场景描述", "视觉描述", "visual", "description", "action", "scene description"],
    "dialogueAudio": ["台词", "对白", "旁白", "音效", "配音", "声音", "音频", "os", "vo", "dialogue", "audio", "sound", "narration"],
    "character": ["角色", "人物", "主体", "出场角色", "演员", "character", "characters", "cast", "subject"],
    "duration": ["时长", "时长(秒)", "时长（秒）", "秒数", "时间", "duration", "sec", "seconds", "time"],
    "h3Prompt": ["提示词", "生视频提示词", "h3提示词", "英文提示词", "ai提示词", "prompt", "h3prompt", "h3_prompt"],
    "recommendedMode": ["模式", "生成模式", "视频模式", "mode", "recommendedmode"],
}


def norm_header(val):
    if val is None:
        return ""
    s = str(val).strip().lower()
    s = re.sub(r"[\s_\-:：()（）\[\]【】/\\]+", "", s)
    return s


def match_col_key(cell_text):
    h = norm_header(cell_text)
    if not h:
        return None
    for key, aliases in HEADER_ALIASES.items():
        for a in aliases:
            na = norm_header(a)
            if h == na or (len(na) >= 2 and na in h):
                return key
    return None


def parse_duration(val, default=5):
    if val is None:
        return default
    if isinstance(val, (int, float)):
        v = int(round(float(val)))
        return max(2, min(15, v)) if v > 0 else default
    s = str(val).strip()
    m = re.search(r"(\d+(?:\.\d+)?)", s)
    if m:
        v = int(round(float(m.group(1))))
        return max(2, min(15, v)) if v > 0 else default
    return default


def parse_mode(val, idx):
    s = str(val or "").strip().lower()
    if "ref" in s or "多图" in s or "参考" in s:
        return "ref2va"
    if "flf" in s or "首尾" in s:
        return "flf2v"
    if "i2v" in s or "图生" in s:
        return "i2v"
    if "control" in s or "控骨" in s:
        return "controlnet_union"
    if "t2v" in s or "文生" in s:
        return "t2v"
    return "ref2va" if idx == 0 else "flf2v"


def extract_shots_from_grid(rows):
    """Detect if a 2D table is a structured storyboard and convert rows into ScriptShot objects."""
    if not rows or len(rows) < 2:
        return None

    header_row_idx = -1
    col_map = {}
    for r_idx, row in enumerate(rows[:10]):
        mapping = {}
        for c_idx, cell in enumerate(row):
            k = match_col_key(cell)
            if k and k not in mapping:
                mapping[k] = c_idx
        has_core = any(k in mapping for k in ("visual", "h3Prompt", "dialogueAudio"))
        if len(mapping) >= 2 and has_core:
            header_row_idx = r_idx
            col_map = mapping
            break

    if header_row_idx < 0:
        return None

    shots = []
    for r_idx in range(header_row_idx + 1, len(rows)):
        row = rows[r_idx]
        if not row or all(str(c or "").strip() == "" for c in row):
            continue

        def get_col(key, fallback=""):
            ci = col_map.get(key)
            if ci is None or ci >= len(row) or row[ci] is None:
                return fallback
            return str(row[ci]).strip()

        visual = get_col("visual")
        h3_prompt = get_col("h3Prompt")
        dialogue = get_col("dialogueAudio")
        names = list(dict.fromkeys(re.findall(r"([\u4e00-\u9fff]{1,6})[：:]", dialogue)))
        moving = re.search(r"奔|跑|追|疾|坠|冲|跃", visual)
        scale = get_col("scale") or ("全景" if moving else "双人中景" if len(names)>1 else "近景" if dialogue else "远景" if re.search("山|城|天际|街道", visual) else "中景")
        camera = get_col("camera") or ("沿动作方向跟拍" if moving else "保持轴线，焦点随发言者转移" if len(names)>1 else "固定机位，留出视线方向空间" if dialogue else "稳定构图，保留环境层次")
        arc = get_col("arc", f"镜头 {len(shots) + 1}") or f"镜头 {len(shots) + 1}"
        character = get_col("character") or "、".join(names) or "主角"
        dur_raw = row[col_map["duration"]] if ("duration" in col_map and col_map["duration"] < len(row)) else None
        duration = parse_duration(dur_raw, min(15, max(4, (len(dialogue)+4)//5)) if dialogue else 5)
        mode = parse_mode(get_col("recommendedMode"), len(shots)) if get_col("recommendedMode") else ("t2v" if len(shots)%6 == 0 else "i2v")

        # Skip summary/total rows at the bottom of Excel sheets
        joined_row = " ".join(str(c or "").strip() for c in row[:3])
        if re.search(r"^(合计|总计|小计|total|sum)\b", joined_row, re.I):
            continue
        if not (visual or h3_prompt or dialogue):
            continue

        if not visual:
            visual = h3_prompt or (f"{names[0]}开口，{names[1]}听完后回应，视线保持相接" if len(names)>1 else f"{character}说话，句末停顿，镜头留在面部反应上")
        if not h3_prompt:
            h3_prompt = f"integrated_multimodal_description:\n[Shot 1] {scale}，{camera}。{visual}\noverall_soundscape: {dialogue or '现场环境声'}\nnon_diegetic_music: N/A"

        shot_num = len(shots) + 1
        raw_num = get_col("shotNumber")
        m_num = re.search(r"\d+", raw_num)
        if m_num:
            try:
                parsed_n = int(m_num.group(0))
                if 1 <= parsed_n <= 999:
                    shot_num = parsed_n
            except Exception:
                pass

        shots.append({
            "id": f"shot-{uuid.uuid4().hex[:8]}",
            "shotNumber": shot_num,
            "arc": arc,
            "scale": scale,
            "camera": camera,
            "duration": duration,
            "character": character,
            "recommendedMode": mode,
            "visual": visual,
            "dialogueAudio": dialogue or "自然环境氛围音",
            "h3Prompt": h3_prompt,
        })

    return shots if shots else None


def read_text_file(path):
    for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk"):
        try:
            with open(path, "r", encoding=enc) as f:
                return f.read()
        except Exception:
            continue
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        return f.read()


def import_document(filepath, original_name=""):
    ext = os.path.splitext(original_name or filepath)[1].lower()
    base_title = os.path.splitext(os.path.basename(original_name or filepath))[0]

    shots = None
    text_blocks = []
    page_count = 1
    source_type = ext.lstrip(".") or "txt"

    if ext == ".xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(filepath, data_only=True)
        page_count = len(wb.sheetnames)
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            rows = [[cell for cell in r] for r in ws.iter_rows(values_only=True)]
            if shots is None:
                found = extract_shots_from_grid(rows)
                if found:
                    shots = found
            lines = []
            for r in rows:
                vals = [str(c).strip() for c in r if c is not None and str(c).strip() != ""]
                if vals:
                    lines.append(" | ".join(vals))
            if lines:
                text_blocks.append(f"【工作表：{sheet_name}】\n" + "\n".join(lines))
        wb.close()

    elif ext == ".xls":
        import xlrd
        book = xlrd.open_workbook(filepath)
        page_count = book.nsheets
        for s_idx in range(book.nsheets):
            sh = book.sheet_by_index(s_idx)
            rows = [[sh.cell_value(r, c) for c in range(sh.ncols)] for r in range(sh.nrows)]
            if shots is None:
                found = extract_shots_from_grid(rows)
                if found:
                    shots = found
            lines = []
            for r in rows:
                vals = [str(c).strip() for c in r if c is not None and str(c).strip() != ""]
                if vals:
                    lines.append(" | ".join(vals))
            if lines:
                text_blocks.append(f"【工作表：{sh.name}】\n" + "\n".join(lines))

    elif ext == ".csv":
        raw = read_text_file(filepath)
        reader = csv.reader(io.StringIO(raw))
        rows = list(reader)
        shots = extract_shots_from_grid(rows)
        lines = [" | ".join(c.strip() for c in r if c.strip()) for r in rows if any(c.strip() for c in r)]
        text_blocks.append("\n".join(lines))

    elif ext == ".docx":
        from docx import Document
        doc = Document(filepath)
        paras = [p.text.strip() for p in doc.paragraphs if p.text and p.text.strip()]
        if paras:
            text_blocks.append("\n".join(paras))
        for tbl in doc.tables:
            rows = [[cell.text.strip().replace("\n", " ") for cell in row.cells] for row in tbl.rows]
            if shots is None:
                found = extract_shots_from_grid(rows)
                if found:
                    shots = found
            tlines = [" | ".join(c for c in r if c) for r in rows if any(r)]
            if tlines:
                text_blocks.append("\n".join(tlines))
        page_count = max(1, len(paras) // 25 + 1)

    elif ext == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(filepath)
        page_count = len(reader.pages)
        for p_idx, page in enumerate(reader.pages):
            txt = (page.extract_text() or "").strip()
            if txt:
                text_blocks.append(txt)
        # Only restore the bounded, typed storyboard attached to a Studio export.
        try:
            embedded = reader.attachments.get("qiyu-storyboard.json", [])
            if embedded and len(embedded[0]) <= 8 * 1024 * 1024:
                saved = json.loads(embedded[0])
                records = saved.get("shots")
                if saved.get("version") == 1 and isinstance(records, list) and 0 < len(records) <= 2000:
                    fields = ["arc", "location", "character", "camera", "scale", "visual", "dialogueAudio", "transitionNote", "h3Prompt", "recommendedMode"]
                    restored = []
                    for i, row in enumerate(records):
                        entry = {key: str(row.get(key) or "") for key in fields}
                        entry.update(id=f"pdf-shot-{i+1}", shotNumber=i+1, duration=max(1, int(row.get("duration") or 5)))
                        restored.append(entry)
                    shots = restored
                    text_blocks = [str(saved.get("story") or base_title)]
        except (AttributeError, KeyError, ValueError, IndexError, TypeError, OverflowError):
            pass
        # Also attempt simple pipe/tab table detection on extracted PDF text
        joined_pdf = "\n".join(text_blocks)
        if not shots and ("\t" in joined_pdf or "|" in joined_pdf):
            sep = "|" if joined_pdf.count("|") > joined_pdf.count("\t") else "\t"
            rows = [[c.strip() for c in line.split(sep)] for line in joined_pdf.splitlines() if sep in line]
            found = extract_shots_from_grid(rows)
            if found:
                shots = found

    else:
        raw = read_text_file(filepath).strip()
        if raw:
            text_blocks.append(raw)

    full_text = "\n\n".join(b for b in text_blocks if b.strip()).strip()
    if shots:
        total_sec = sum(int(s.get("duration") or 5) for s in shots)
        # Build concise story summary from non-table prose or first 4 shots
        story_summary = full_text[:1200] if len(full_text) <= 1200 else (
            f"《{base_title}》共导入 {len(shots)} 个分镜（总时长约 {total_sec} 秒）：\n"
            + "\n".join(f"#{s['shotNumber']} {s['visual'][:60]}" for s in shots[:6])
        )
        return {
            "ok": True,
            "mode": "storyboard_table",
            "sourceType": source_type,
            "filename": original_name or os.path.basename(filepath),
            "title": base_title,
            "pageCount": page_count,
            "story": story_summary,
            "rawTextLength": len(full_text),
            "shots": shots,
            "totalDurationSec": total_sec,
            "summary": f"已从 {ext.upper()} 表格直接解析出 {len(shots)} 个结构化分镜（预计总时长 {total_sec}s），可直接微调或一键批量建节点",
        }
    else:
        if not full_text:
            raise ValueError(f"未能从 {original_name or filepath} 提取到可读文字（如果是纯图片扫描版 PDF，请先 OCR 转文字）")
        est_shots = max(4, min(24, round(len(full_text) / 140)))
        return {
            "ok": True,
            "mode": "text_script",
            "sourceType": source_type,
            "filename": original_name or os.path.basename(filepath),
            "title": base_title,
            "pageCount": page_count,
            "story": full_text[:12000],
            "rawTextLength": len(full_text),
            "shots": [],
            "recommendedShotCount": est_shots,
            "recommendedDurationSec": est_shots * 5,
            "summary": f"已提取 {ext.upper()} 剧本文本（{len(full_text)} 字 / {page_count} 页），点击「AI 自动拆解分镜」即可生成镜头表",
        }


def export_xlsx(payload, out_path):
    import openpyxl
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "分镜脚本表"

    title = payload.get("title") or "Qiyu Studio 分镜脚本"
    story = (payload.get("story") or "").strip()
    shots = payload.get("shots") or []

    thin = Side(style="thin", color="D4D8E0")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    # Title banner
    ws.merge_cells("A1:I1")
    ws["A1"] = f"{title} · Qiyu Studio 结构化分镜表"
    ws["A1"].font = Font(name="Microsoft YaHei", size=14, bold=True, color="FFFFFF")
    ws["A1"].fill = PatternFill("solid", fgColor="18181B")
    ws["A1"].alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[1].height = 30

    ws.merge_cells("A2:I2")
    ws["A2"] = f"故事大纲：{story[:500]}" if story else "故事大纲：（空）"
    ws["A2"].font = Font(name="Microsoft YaHei", size=10, color="3F3F46")
    ws["A2"].fill = PatternFill("solid", fgColor="F4F4F5")
    ws["A2"].alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[2].height = 36

    headers = ["镜号", "剧情阶段", "景别", "运镜", "画面描述", "MiniMax H3 提示词", "对白 / 32kHz 音效", "绑定角色 / 模式", "时长(秒)"]
    widths = [8, 14, 15, 18, 34, 42, 28, 20, 11]
    for idx, (h, w) in enumerate(zip(headers, widths), start=1):
        cell = ws.cell(row=3, column=idx, value=h)
        cell.font = Font(name="Microsoft YaHei", size=10, bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="0F172A")
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = border
        ws.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = w
    ws.row_dimensions[3].height = 26

    for r_i, s in enumerate(shots, start=4):
        vals = [
            int(s.get("shotNumber") or (r_i - 3)),
            s.get("arc") or "",
            s.get("scale") or "",
            s.get("camera") or "",
            s.get("visual") or "",
            s.get("h3Prompt") or "",
            s.get("dialogueAudio") or "",
            f"{s.get('character') or '主角'} / {s.get('recommendedMode') or 'flf2v'}",
            int(s.get("duration") or 5),
        ]
        fill = PatternFill("solid", fgColor="FFFFFF" if r_i % 2 == 0 else "F8FAFC")
        for c_i, v in enumerate(vals, start=1):
            cell = ws.cell(row=r_i, column=c_i, value=v)
            cell.font = Font(name="Microsoft YaHei", size=10, color="18181B")
            cell.fill = fill
            cell.border = border
            cell.alignment = Alignment(
                horizontal="center" if c_i in (1, 9) else "left",
                vertical="top",
                wrap_text=True,
            )
        ws.row_dimensions[r_i].height = 52

    total_row = len(shots) + 4
    ws.cell(row=total_row, column=1, value="合计").font = Font(name="Microsoft YaHei", size=10, bold=True)
    ws.cell(row=total_row, column=2, value=f"共 {len(shots)} 镜头").font = Font(name="Microsoft YaHei", size=10, bold=True)
    dur_cell = ws.cell(row=total_row, column=9, value=f"=SUM(I4:I{total_row - 1})" if shots else 0)
    dur_cell.font = Font(name="Microsoft YaHei", size=10, bold=True, color="0284C7")
    dur_cell.alignment = Alignment(horizontal="center", vertical="center")
    for c_i in range(1, 10):
        c = ws.cell(row=total_row, column=c_i)
        c.fill = PatternFill("solid", fgColor="EFF6FF")
        c.border = border
    ws.freeze_panes = "A4"
    wb.save(out_path)


def export_docx(payload, out_path):
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor

    doc = Document()
    normal_style = doc.styles["Normal"]
    normal_style.font.name = "Microsoft YaHei"
    normal_style._element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft YaHei")
    normal_style.font.size = Pt(10)

    title = payload.get("title") or "Qiyu Studio 分镜脚本"
    story = (payload.get("story") or "").strip()
    shots = payload.get("shots") or []
    total_sec = sum(int(s.get("duration") or 5) for s in shots)

    h = doc.add_heading(title, level=1)
    for run in h.runs:
        run.font.name = "Microsoft YaHei"
        run._element.rPr.rFonts.set(qn("w:eastAsia"), "Microsoft YaHei")

    meta_p = doc.add_paragraph(f"导出自 Qiyu Studio  |  共 {len(shots)} 个分镜  |  预估总时长 {total_sec} 秒")
    if meta_p.runs:
        meta_p.runs[0].font.color.rgb = RGBColor(0x64, 0x74, 0x8B)
        meta_p.runs[0].font.size = Pt(9.5)

    if story:
        doc.add_heading("一、故事大纲 / 剧本正文", level=2)
        doc.add_paragraph(story)

    doc.add_heading("二、结构化分镜表", level=2)
    headers = ["镜号", "景别 / 运镜", "画面与 H3 提示词", "对白 / 32kHz 音效", "角色 / 模式", "时长"]
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"

    def set_bg(cell, hex_color):
        shd = OxmlElement("w:shd")
        shd.set(qn("w:fill"), hex_color)
        cell._tc.get_or_add_tcPr().append(shd)

    for i, text in enumerate(headers):
        cell = table.rows[0].cells[i]
        cell.text = text
        set_bg(cell, "1E293B")
        for p in cell.paragraphs:
            for r in p.runs:
                r.bold = True
                r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
                r.font.size = Pt(9.5)

    for idx, s in enumerate(shots):
        row = table.add_row().cells
        row[0].text = f"#{s.get('shotNumber') or (idx + 1)}"
        row[1].text = f"{s.get('scale') or ''}\n{s.get('camera') or ''}".strip()
        vis = s.get("visual") or ""
        pr = s.get("h3Prompt") or ""
        row[2].text = f"{vis}\n[H3 Prompt] {pr}".strip() if pr and pr != vis else (vis or pr)
        row[3].text = s.get("dialogueAudio") or ""
        row[4].text = f"{s.get('character') or '主角'}\n({s.get('recommendedMode') or 'flf2v'})"
        row[5].text = f"{int(s.get('duration') or 5)}s"
        if idx % 2 == 1:
            for c in row:
                set_bg(c, "F8FAFC")

    doc.save(out_path)


def export_pdf(payload, out_path):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from xml.sax.saxutils import escape

    font_name = "Helvetica"
    for candidate in (r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf", r"C:\Windows\Fonts\simsun.ttc"):
        if os.path.exists(candidate):
            try:
                pdfmetrics.registerFont(TTFont("StudioCN", candidate, subfontIndex=0))
                font_name = "StudioCN"
                break
            except Exception:
                continue

    title = payload.get("title") or "Qiyu Studio 分镜脚本"
    story = (payload.get("story") or "").strip()
    shots = payload.get("shots") or []
    total_sec = sum(int(s.get("duration") or 5) for s in shots)

    doc = SimpleDocTemplate(
        out_path,
        pagesize=landscape(A4),
        leftMargin=26,
        rightMargin=26,
        topMargin=26,
        bottomMargin=26,
    )
    styles = getSampleStyleSheet()
    st_title = ParagraphStyle("TitleCN", parent=styles["Heading1"], fontName=font_name, fontSize=16, leading=22, textColor=colors.HexColor("#0F172A"))
    st_meta = ParagraphStyle("MetaCN", parent=styles["Normal"], fontName=font_name, fontSize=9, leading=13, textColor=colors.HexColor("#64748B"))
    st_body = ParagraphStyle("BodyCN", parent=styles["Normal"], fontName=font_name, fontSize=9.2, leading=14, textColor=colors.HexColor("#1E293B"))
    st_cell = ParagraphStyle("CellCN", parent=styles["Normal"], fontName=font_name, fontSize=8.5, leading=12.5, textColor=colors.HexColor("#18181B"))
    st_hdr = ParagraphStyle("HdrCN", parent=styles["Normal"], fontName=font_name, fontSize=9, leading=12, textColor=colors.white)

    elems = [
        Paragraph(escape(f"{title} · 结构化分镜表"), st_title),
        Paragraph(escape(f"弃淤画布导出 · 附可回读分镜数据  |  共 {len(shots)} 镜头  |  预计总时长 {total_sec} 秒"), st_meta),
        Spacer(1, 8),
    ]
    if story:
        elems.append(Paragraph(escape(f"故事大纲：{story[:800]}").replace("\n", "<br/>"), st_body))
        elems.append(Spacer(1, 10))

    headers = ["镜号", "景别 / 运镜", "画面与 MiniMax H3 提示词", "对白 / 32kHz 音效", "角色 / 模式", "时长"]
    table_data = [[Paragraph(escape(h), st_hdr) for h in headers]]
    for idx, s in enumerate(shots):
        vis = s.get("visual") or ""
        pr = s.get("h3Prompt") or ""
        combined = f"{vis}\n[H3] {pr}" if (pr and pr != vis) else (vis or pr)
        table_data.append([
            Paragraph(escape(f"#{s.get('shotNumber') or (idx + 1)}"), st_cell),
            Paragraph(escape(f"{s.get('scale') or ''}\n{s.get('camera') or ''}").replace("\n", "<br/>"), st_cell),
            Paragraph(escape(combined).replace("\n", "<br/>"), st_cell),
            Paragraph(escape(s.get("dialogueAudio") or "").replace("\n", "<br/>"), st_cell),
            Paragraph(escape(f"{s.get('character') or '主角'}\n{s.get('recommendedMode') or 'flf2v'}").replace("\n", "<br/>"), st_cell),
            Paragraph(escape(f"{int(s.get('duration') or 5)}s"), st_cell),
        ])

    t = Table(table_data, colWidths=[38, 118, 320, 165, 100, 42], repeatRows=1, splitInRow=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F172A")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]))
    elems.append(t)
    doc.build(elems)
    if shots:
        from pypdf import PdfReader, PdfWriter
        import io
        with open(out_path, "rb") as f:
            reader = PdfReader(io.BytesIO(f.read()))
        writer = PdfWriter()
        writer.clone_document_from_reader(reader)
        fields = ("arc", "location", "character", "camera", "scale", "visual", "dialogueAudio", "transitionNote", "h3Prompt", "recommendedMode", "duration")
        records = [{k: s.get(k) for k in fields} for s in shots]
        payload = json.dumps(dict(version=1, story=story[:800], shots=records), ensure_ascii=False).encode("utf8")
        writer.add_attachment("qiyu-storyboard.json", payload)
        with open(out_path,"wb") as f:
            writer.write(f)


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "Usage: doc_script_io.py <import|export> ..."}, ensure_ascii=False))
        sys.exit(1)
    cmd = sys.argv[1]
    try:
        if cmd == "import":
            fp = sys.argv[2]
            orig = sys.argv[3] if len(sys.argv) > 3 else os.path.basename(fp)
            res = import_document(fp, orig)
            print(json.dumps(res, ensure_ascii=False))
        elif cmd == "export":
            fmt = sys.argv[2].lower()
            payload_path = sys.argv[3]
            out_path = sys.argv[4]
            payload = json.load(open(payload_path, "r", encoding="utf-8"))
            if fmt == "xlsx":
                export_xlsx(payload, out_path)
            elif fmt == "docx":
                export_docx(payload, out_path)
            elif fmt == "pdf":
                export_pdf(payload, out_path)
            else:
                raise ValueError(f"Unsupported export format: {fmt}")
            print(json.dumps({"ok": True, "format": fmt, "outPath": out_path, "sizeBytes": os.path.getsize(out_path)}, ensure_ascii=False))
        else:
            raise ValueError(f"Unknown command: {cmd}")
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
