/**
 * Markdown 转 Word 文档转换脚本
 * 将Markdown文件转换为Microsoft Word文档（.docx格式）
 * 使用方法: npx tsx src/scripts/convert-md-to-docx.ts
 */

import * as path from 'path';
import * as fs from 'fs';
import { execSync } from 'child_process';
import MarkdownIt from 'markdown-it';
import { Document, Packer, Paragraph, HeadingLevel, TextRun, UnorderedList, OrderedList, ListItem, Table, TableRow, TableCell, BorderStyle, AlignmentType } from 'docx';

/**
 * 将Markdown转换为Word文档
 */
async function convertMarkdownToDocx(inputPath: string, outputPath: string): Promise<void> {
  try {
    // 读取Markdown文件
    const markdownContent = fs.readFileSync(inputPath, 'utf-8');

    console.log(`  📖 读取文件内容: ${markdownContent.length} 字符`);

    // 初始化markdown-it解析器
    const md = new MarkdownIt();

    // 解析Markdown为tokens
    const tokens = md.parse(markdownContent, {});

    console.log(`  🔍 解析Token数量: ${tokens.length} 个`);

    // 转换tokens为Word文档段落
    const paragraphs: Paragraph[] = [];
    let i = 0;
    let headingCount = 0;
    let paragraphCount = 0;
    let tableCount = 0;
    let codeBlockCount = 0;

    while (i < tokens.length) {
      const token = tokens[i];

      // 处理标题
      if (token.type === 'heading_open') {
        const level = parseInt(token.tag.substring(1));
        const contentToken = tokens[i + 1];
        const text = contentToken?.content || '';

        if (text.trim()) {
          paragraphs.push(
            new Paragraph({
              text: text,
              heading: getHeadingLevel(level),
              spacing: { line: 240, lineRule: 'auto' }
            })
          );
          headingCount++;
        }

        i += 3; // 跳过heading_open, inline, heading_close
        continue;
      }

      // 处理段落
      if (token.type === 'paragraph_open') {
        const contentToken = tokens[i + 1];
        if (contentToken?.type === 'inline' && contentToken.content?.trim()) {
          paragraphs.push(
            new Paragraph({
              text: contentToken.content,
              spacing: { line: 240, lineRule: 'auto' }
            })
          );
          paragraphCount++;
        }
        i += 3; // 跳过paragraph_open, inline, paragraph_close
        continue;
      }

      // 处理代码块
      if (token.type === 'fence') {
        const codeContent = token.content || '';
        if (codeContent.trim()) {
          paragraphs.push(
            new Paragraph({
              text: codeContent,
              spacing: { line: 240, lineRule: 'auto' }
            })
          );
          codeBlockCount++;
        }
        i++;
        continue;
      }

      // 处理HTML块（包括表格）
      if (token.type === 'html_block') {
        const htmlContent = token.content || '';

        // 处理HTML表格
        if (htmlContent.includes('<table>')) {
          const rows = htmlContent.match(/<tr>[\s\S]*?<\/tr>/g) || [];

          if (rows.length > 0) {
            const tableRows = rows.map(row => {
              const cells = row.match(/<t[dh]>[\s\S]*?<\/t[dh]>/g) || [];
              return new TableRow({
                children: cells.map(cell => {
                  const cellText = cell.replace(/<[^>]*>/g, '').trim();
                  return new TableCell({
                    children: [new Paragraph(cellText)],
                    borders: {
                      top: { style: BorderStyle.single, size: 1, color: '000000' },
                      bottom: { style: BorderStyle.single, size: 1, color: '000000' },
                      left: { style: BorderStyle.single, size: 1, color: '000000' },
                      right: { style: BorderStyle.single, size: 1, color: '000000' }
                    }
                  });
                })
              });
            });

            paragraphs.push(
              new Table({
                rows: tableRows,
                width: { size: 100, type: 'pct' }
              })
            );
            tableCount++;
          }
        } else if (htmlContent.trim()) {
          // 处理其他HTML内容
          paragraphs.push(
            new Paragraph({
              text: htmlContent.replace(/<[^>]*>/g, '').trim(),
              spacing: { line: 240, lineRule: 'auto' }
            })
          );
        }
        i++;
        continue;
      }

      i++;
    }

    console.log(`  ✅ 解析结果:`);
    console.log(`     - 标题: ${headingCount} 个`);
    console.log(`     - 段落: ${paragraphCount} 个`);
    console.log(`     - 表格: ${tableCount} 个`);
    console.log(`     - 代码块: ${codeBlockCount} 个`);
    console.log(`     - 总段落数: ${paragraphs.length} 个`);

    if (paragraphs.length === 0) {
      console.log(`  ⚠️  警告: 未解析到任何内容！`);
    }

    // 创建Word文档
    const doc = new Document({
      sections: [{
        children: paragraphs.length > 0 ? paragraphs : [new Paragraph('（文档内容为空）')]
      }]
    });

    // 保存文档
    const buffer = await Packer.toBuffer(doc);
    fs.writeFileSync(outputPath, buffer);

  } catch (error) {
    throw new Error(`转换失败: ${error}`);
  }
}

/**
 * 获取Word文档的标题级别
 */
function getHeadingLevel(level: number): HeadingLevel {
  const levels: Record<number, HeadingLevel> = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
    4: HeadingLevel.HEADING_4,
    5: HeadingLevel.HEADING_5,
    6: HeadingLevel.HEADING_6
  };
  return levels[level] || HeadingLevel.HEADING_6;
}

/**
 * 主函数
 */
async function main() {
  console.log('═'.repeat(100));
  console.log('【Markdown转Word】文档格式转换');
  console.log('═'.repeat(100) + '\n');

  try {
    // 获取命令行参数或使用默认值
    const args = process.argv.slice(2);
    let sourceFile = '/Users/beryl/Desktop/Coding for Region/prompt/analysis.md';

    if (args.length > 0) {
      sourceFile = args[0];
    }

    const outputDir = '/Users/beryl/Desktop/Coding for Region/backend/output';
    const fileName = path.basename(sourceFile, path.extname(sourceFile));
    const outputFile = path.join(outputDir, `${fileName}.docx`);

    console.log('【步骤1】检查源文件');
    console.log('─'.repeat(100));
    console.log(`📄 源文件路径: ${sourceFile}`);

    // 检查源文件是否存在
    if (!fs.existsSync(sourceFile)) {
      throw new Error(`源文件不存在: ${sourceFile}`);
    }

    const sourceStats = fs.statSync(sourceFile);
    console.log(`✅ 源文件存在`);
    console.log(`📊 源文件大小: ${(sourceStats.size / 1024).toFixed(2)} KB`);

    console.log('\n【步骤2】检查输出目录');
    console.log('─'.repeat(100));
    console.log(`📁 输出目录: ${outputDir}`);

    // 创建输出目录（如果不存在）
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
      console.log(`✅ 创建输出目录`);
    } else {
      console.log(`✅ 输出目录已存在`);
    }

    console.log('\n【步骤3】执行转换');
    console.log('─'.repeat(100));
    console.log(`🔄 正在转换: ${path.basename(sourceFile)} → ${path.basename(outputFile)}`);

    // 执行转换
    await convertMarkdownToDocx(sourceFile, outputFile);

    console.log(`✅ 转换完成`);

    console.log('\n【步骤4】验证输出文件');
    console.log('─'.repeat(100));

    // 检查输出文件是否成功创建
    if (!fs.existsSync(outputFile)) {
      throw new Error('输出文件未成功创建');
    }

    const outputStats = fs.statSync(outputFile);
    const fileSizeInMB = (outputStats.size / (1024 * 1024)).toFixed(2);
    const fileSizeInBytes = outputStats.size;

    console.log(`✅ 输出文件已创建`);
    console.log(`📊 输出文件大小: ${fileSizeInMB} MB (${fileSizeInBytes} bytes)`);

    console.log('\n【转换结果】');
    console.log('─'.repeat(100));
    console.log(`✅ 转换状态: 成功`);
    console.log(`📄 源文件: ${sourceFile}`);
    console.log(`📄 目标文件: ${outputFile}`);
    console.log(`📊 文件大小: ${fileSizeInMB} MB`);

    console.log('\n' + '═'.repeat(100));
    console.log('✅ 所有操作完成！');
    console.log('═'.repeat(100) + '\n');

  } catch (error) {
    console.error('\n❌ 转换失败:', error instanceof Error ? error.message : String(error));
    console.log('\n' + '═'.repeat(100));
    console.log('❌ 转换过程中发生错误');
    console.log('═'.repeat(100) + '\n');
    process.exit(1);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('错误:', error);
    process.exit(1);
  });

