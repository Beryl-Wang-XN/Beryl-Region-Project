#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Azure Products by Region Data Extractor
Extracts product deployment status for specific regions from Azure HTML
"""

import re
import json
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

# Target regions and their column indices (0-based)
TARGET_REGIONS = {
    'Israel Central': 37,
    'Qatar Central': 49,
    'UAE Central*': 56,
    'UAE North': 57
}

# Status colors for Excel
STATUS_COLORS = {
    'Generally Available': 'C6EFCE',  # Green
    'In Public Preview': 'FFC7CE',   # Red
    'Retiring': 'FFEB9C',            # Yellow
    'Not Available': 'E2EFDA'        # Light gray
}

def parse_azure_html(html_content):
    """Parse Azure HTML and extract product data"""
    products = []
    
    # Find tbody with id="data-rows"
    tbody_match = re.search(r'<tbody[^>]*id="data-rows">([\s\S]*?)<\/tbody>', html_content)
    if not tbody_match:
        print("❌ Could not find data-rows tbody")
        return products
    
    tbody_content = tbody_match.group(1)
    rows = re.findall(r'<tr[^>]*>([\s\S]*?)<\/tr>', tbody_content)
    
    print(f"✓ Found {len(rows)} product rows")
    
    for row in rows:
        cells = re.findall(r'<td[^>]*>([\s\S]*?)<\/td>', row)
        
        if len(cells) > 0:
            # Extract product name from first cell
            product_name_match = re.search(r'>([^<]+)<', cells[0])
            product_name = product_name_match.group(1).strip() if product_name_match else ''
            
            if product_name and product_name != 'Products':
                product_data = {'product': product_name, 'regions': {}}
                
                # Extract status for each target region
                for region, col_index in TARGET_REGIONS.items():
                    if col_index < len(cells):
                        cell_content = cells[col_index]
                        status = 'Not Available'
                        
                        if 'class="availability-dot"' in cell_content:
                            status = 'Generally Available'
                        elif 'class="preview-box"' in cell_content:
                            status = 'In Public Preview'
                        elif 'class="arrow-up"' in cell_content:
                            status = 'Retiring'
                        
                        product_data['regions'][region] = status
                
                products.append(product_data)
    
    return products

def create_excel(products, output_path):
    """Create Excel file with product data"""
    wb = Workbook()
    ws = wb.active
    ws.title = 'Azure Products'
    
    # Create header row
    headers = ['Product Name'] + list(TARGET_REGIONS.keys())
    ws.append(headers)
    
    # Format header row
    header_font = Font(bold=True, color='FFFFFF')
    header_fill = PatternFill(start_color='366092', end_color='366092', fill_type='solid')
    
    for cell in ws[1]:
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    
    # Add data rows
    for product in products:
        row = [product['product']]
        for region in TARGET_REGIONS.keys():
            status = product['regions'].get(region, 'Unknown')
            row.append(status)
        ws.append(row)
    
    # Set column widths
    ws.column_dimensions['A'].width = 40
    for col_idx in range(2, len(headers) + 1):
        col_letter = chr(64 + col_idx)
        ws.column_dimensions[col_letter].width = 18
    
    # Apply colors to data cells
    for row_idx, product in enumerate(products, 2):
        for col_idx, region in enumerate(TARGET_REGIONS.keys(), 2):
            cell = ws.cell(row=row_idx, column=col_idx)
            status = product['regions'].get(region, 'Unknown')
            if status in STATUS_COLORS:
                cell.fill = PatternFill(start_color=STATUS_COLORS[status], 
                                       end_color=STATUS_COLORS[status], 
                                       fill_type='solid')
            cell.alignment = Alignment(horizontal='center', vertical='center')
    
    # Save workbook
    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(str(output_path))
    return len(products)

if __name__ == '__main__':
    # Read HTML from stdin or file
    import sys
    
    if len(sys.argv) > 1:
        html_file = sys.argv[1]
        with open(html_file, 'r') as f:
            html_content = f.read()
    else:
        html_content = sys.stdin.read()
    
    # Parse HTML
    products = parse_azure_html(html_content)
    print(f"✓ Extracted {len(products)} products")
    
    # Show first 10 products
    print("\n" + "="*100)
    print("First 10 Products Sample:")
    print("="*100)
    for idx, product in enumerate(products[:10], 1):
        print(f"\n{idx}. {product['product']}")
        for region in TARGET_REGIONS.keys():
            status = product['regions'].get(region, 'Unknown')
            print(f"   {region}: {status}")
    
    # Create Excel file
    output_path = Path('/Users/beryl/Desktop/Coding for Region/backend/output/Azure_products_by_region.xlsx')
    count = create_excel(products, output_path)
    print(f"\n✓ Excel file created: {output_path}")
    print(f"✓ Total products: {count}")

