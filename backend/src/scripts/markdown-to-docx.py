#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import re
import sys
from pathlib import Path
from docx import Document
from docx.shared import Pt, RGBColor, Inches
from docx.enum.text import WD_ALIGN_PARAGRAPH

def parse_markdown_to_docx(md_file, docx_file):
    """将 Markdown 文件转换为 Word 文档"""
    
    # 读取 Markdown 文件
    with open(md_file, 'r', encoding='utf-8') as f:
        content = f.read()
    
    # 创建 Word 文档
    doc = Document()
    
    # 按行处理
    lines = content.split('\n')
    i = 0
    
    while i < len(lines):
        line = lines[i]
        
        # 处理标题
        if line.startswith('# '):
            text = line[2:].strip()
            p = doc.add_heading(text, level=1)
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        elif line.startswith('## '):
            text = line[3:].strip()
            p = doc.add_heading(text, level=2)
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        elif line.startswith('### '):
            text = line[4:].strip()
            p = doc.add_heading(text, level=3)
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        
        # 处理表格
        elif line.startswith('|'):
            table_lines = []
            while i < len(lines) and lines[i].startswith('|'):
                table_lines.append(lines[i])
                i += 1
            i -= 1
            
            # 解析表格
            if len(table_lines) >= 3:
                headers = [cell.strip() for cell in table_lines[0].split('|')[1:-1]]
                rows = []
                for j in range(2, len(table_lines)):
                    row = [cell.strip() for cell in table_lines[j].split('|')[1:-1]]
                    if row and len(row) == len(headers):
                        rows.append(row)
                
                # 创建表格
                if headers and rows:
                    table = doc.add_table(rows=len(rows) + 1, cols=len(headers))
                    table.style = 'Light Grid Accent 1'
                    
                    # 添加表头
                    header_cells = table.rows[0].cells
                    for idx, header in enumerate(headers):
                        header_cells[idx].text = header
                        for paragraph in header_cells[idx].paragraphs:
                            for run in paragraph.runs:
                                run.font.bold = True
                    
                    # 添加行
                    for row_idx, row in enumerate(rows):
                        row_cells = table.rows[row_idx + 1].cells
                        for col_idx, cell_text in enumerate(row):
                            row_cells[col_idx].text = cell_text
        
        # 处理列表
        elif line.startswith('- '):
            text = line[2:].strip()
            p = doc.add_paragraph(text, style='List Bullet')
        
        # 处理粗体和斜体
        elif line.strip() and not line.startswith('---'):
            # 处理包含格式的文本
            p = doc.add_paragraph()
            process_formatted_text(p, line)
        
        # 处理空行
        elif not line.strip():
            doc.add_paragraph()
        
        i += 1
    
    # 保存文档
    doc.save(docx_file)
    print(f"✅ 文件已成功转换: {docx_file}")

def process_formatted_text(paragraph, text):
    """处理包含格式的文本（粗体、斜体等）"""
    # 简单的格式处理
    pattern = r'\*\*(.+?)\*\*|__(.+?)__|_(.+?)_|\*(.+?)\*'
    
    last_end = 0
    for match in re.finditer(pattern, text):
        # 添加普通文本
        if match.start() > last_end:
            paragraph.add_run(text[last_end:match.start()])
        
        # 添加格式化文本
        if match.group(1):  # **text**
            run = paragraph.add_run(match.group(1))
            run.bold = True
        elif match.group(2):  # __text__
            run = paragraph.add_run(match.group(2))
            run.bold = True
        elif match.group(3):  # _text_
            run = paragraph.add_run(match.group(3))
            run.italic = True
        elif match.group(4):  # *text*
            run = paragraph.add_run(match.group(4))
            run.italic = True
        
        last_end = match.end()
    
    # 添加剩余文本
    if last_end < len(text):
        paragraph.add_run(text[last_end:])

if __name__ == '__main__':
    md_file = '/Users/beryl/Desktop/Coding for Region/backend/output/Riyadh_analysis.md'
    docx_file = '/Users/beryl/Desktop/Coding for Region/backend/output/Riyadh_analysis.docx'
    
    try:
        parse_markdown_to_docx(md_file, docx_file)
    except Exception as e:
        print(f"❌ 转换失败: {e}")
        sys.exit(1)

