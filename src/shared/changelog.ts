export type ChangelogCategory = 'feature' | 'improvement' | 'fix'

export interface ChangelogSection {
  category: ChangelogCategory
  items: string[]
}

export interface VersionChangelogEntry {
  version: string
  title: string
  date: string
  sections: ChangelogSection[]
  notes: string
  highlightExtensionBanner?: boolean
}

const CATEGORY_HEADING: Record<ChangelogCategory, string> = {
  feature: '新增功能',
  improvement: '体验优化',
  fix: '问题修复'
}

export function formatSectionsToMarkdown(sections: ChangelogSection[]): string {
  return sections
    .filter((s) => s.items.length > 0)
    .map((s) => `### ${CATEGORY_HEADING[s.category]}\n${s.items.map((it) => `- ${it}`).join('\n')}`)
    .join('\n\n')
}

function detectCategoryFromHeading(rawHeading: string): ChangelogCategory | null {
  const clean = rawHeading.replace(/[#*`:\s：]/g, '')
  if (/(新增功能|新功能|新增特性|新增|亮点)/.test(clean)) return 'feature'
  if (/(体验优化|性能优化|优化|改进|提升|打磨|升级)/.test(clean)) return 'improvement'
  if (/(问题修复|缺陷修复|修复|修正|安全加固)/.test(clean)) return 'fix'
  return null
}

function cleanMarkdownInline(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim()
}

/**
 * Parses categorized Markdown release notes (### 新增功能 / ### 体验优化 / ### 问题修复)
 * into structured sections so both Settings Changelog and Update modals share the same
 * color-coded card layout. Returns null when notes don't follow categorized headings.
 */
export function parseMarkdownToChangelogSections(markdown: string): ChangelogSection[] | null {
  if (!markdown || !markdown.trim()) return null
  const lines = markdown.split(/\r?\n/)
  const sections: ChangelogSection[] = []
  let current: ChangelogSection | null = null
  let foundAnyHeading = false

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    const headingMatch = /^#{2,4}\s+(.+)$/.exec(line)
    if (headingMatch) {
      const cat = detectCategoryFromHeading(headingMatch[1])
      if (cat) {
        foundAnyHeading = true
        const existing = sections.find((s) => s.category === cat)
        if (existing) {
          current = existing
        } else {
          current = { category: cat, items: [] }
          sections.push(current)
        }
      } else {
        // Ignore generic top-level version title headings like "### PrismVault v1.1.0"
        current = null
      }
      continue
    }

    const bulletMatch = /^[-*•]\s+(.+)$/.exec(line)
    if (bulletMatch && current) {
      const cleaned = cleanMarkdownInline(bulletMatch[1])
      if (cleaned) current.items.push(cleaned)
    }
  }

  if (!foundAnyHeading) return null
  const nonEmpty = sections.filter((s) => s.items.length > 0)
  return nonEmpty.length > 0 ? nonEmpty : null
}

function createEntry(data: {
  version: string
  title: string
  date: string
  sections: ChangelogSection[]
  highlightExtensionBanner?: boolean
}): VersionChangelogEntry {
  return {
    ...data,
    notes: formatSectionsToMarkdown(data.sections)
  }
}

/**
 * Built-in plain-language release history ordered from newest to oldest.
 * Shown in Settings -> 更新日志 and offline inside the post-update WhatsNew dialog.
 */
export const ALL_CHANGELOG_ENTRIES: VersionChangelogEntry[] = [
  createEntry({
    version: '1.3.2',
    title: '新增提取视频音频功能',
    date: '2026-12-31',
    sections: [
      {
        category: 'feature',
        items: [
          '新增提取视频音频功能：支持将带音轨的视频单独导出为 MP3（可选 128 / 192 / 320 kbps）、M4A / AAC（原音轨为 AAC 时支持极速无损直出）、WAV 或 FLAC 音频，可选择导出到原目录（自动命名为「视频原名_audio.<格式>」并自动入库、继承分组）或自选路径保存；右键菜单、视频预览操作栏和右侧信息栏均可一键打开，且仅对确认包含音轨的视频显示（老库未探测过的视频会在查看或右键时自动识别）。'
        ]
      }
    ]
  }),
  createEntry({
    version: '1.3.1',
    title: '修复拖放素材到外部软件时偶发弹窗报错',
    date: '2026-12-29',
    sections: [
      {
        category: 'fix',
        items: [
          '修复向 AE 等外部软件拖放素材时，偶发弹出「Controller is already closed」主进程错误弹窗的问题：在悬停视频预览或文件读取被中途打断时立即安全停止并关闭文件句柄，不再往已关闭的通道写入数据。'
        ]
      }
    ]
  }),
  createEntry({
    version: '1.3.0',
    title: '置顶参考浮窗（图片与视频）、视频滑扫与剪辑转 GIF、分组打包导出与最近查看',
    date: '2026-12-27',
    sections: [
      {
        category: 'feature',
        items: [
          '独立置顶参考浮窗（图片与视频通用）：右键图片或视频，或在预览栏点击「浮窗」，即可弹出始终置顶在最前方的精简参考小窗；按住画面任意位置就能拖动移动，支持调透明度（25%–100%）、水平翻转（H）、黑白灰度（G），图片支持滚轮缩放平移，视频支持悬浮进度条、倍速切换（0.25x–2x）、循环、静音（M）和 A–B 区间循环，画画、建模或剪辑对照参考非常顺手。',
          '视频卡片鼠标滑扫预览：在素材列表里把鼠标悬停在视频卡片上左右滑动，可以直接按位置快速浏览画面与时间点，停下片刻即可从该处顺畅播放，找动作镜头不用逐个点开。',
          '视频区间循环、截帧入库与裁切转 GIF：视频预览新增 A–B 区间循环（快捷键 [ 设起点、] 设终点、\\ 清除），方便盯着某个动作反复看；顶栏新增「截帧入库」，把当前画面按原分辨率保存为 PNG 图片并自动归入原分组；点击「裁切 / 转 GIF」可直接把选定片段导出为 MP4 或清晰 GIF 动图。',
          '分组一键打包导出：右键任意自定义分组即可选择「打包为 ZIP」或「导出到文件夹」，支持一并包含子分组、保留文件夹层级并同步生成 Markdown 备注汇总文件，分享素材或项目归档一步到位。',
          '复制轻量图（适合微信 / QQ 聊天）：右键图片、右侧栏或预览顶栏「复制 ▾」菜单新增「复制轻量图」，自动把超大高清原图压缩成清晰合适的位图放进剪贴板，贴到聊天软件里直接发图片不卡顿、也不会变成文件附件。',
          '「最近查看」快捷入口：左侧栏新增「最近查看」，预览、对比或通过参考浮窗看过的素材都会按查看时间自动排在前面，来回找参考图不怕翻丢，顶部支持一键清空记录。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '图片预览工具条更清爽：将缩放、旋转、镜像翻转（H）、黑白灰度（G）、吸管取色（I）和快速裁剪收拢到画面底部的悬浮毛玻璃工具条，顶栏精简为返回、翻页、完整文件名与高频快捷操作，彻底告别顶栏拥挤和文字被挤截。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复特定情况下视频预览或浮窗刚打开时画面黑屏的问题，并同步加固视频裁切弹窗与内嵌播放器的切换稳定性。'
        ]
      }
    ]
  }),
  createEntry({
    version: '1.2.0',
    title: '画布框选、批量重命名、全新字体预览工作台、多格式兼容与图片快速编辑',
    date: '2026-12-26',
    sections: [
      {
        category: 'feature',
        items: [
          '画布鼠标框选：在素材列表空白处按住鼠标左键拖动即可拉出框选区域，支持按住 Ctrl 或 Shift 叠加选中，拖到边缘会自动滚动翻页。',
          '批量重命名器（F2）：选中单个或多个素材按 F2 即可批量改名，支持按编号/日期/尺寸模板命名、查找替换以及添加前后缀或改大小写，改名前实时检查重名与非法字符，改完不丢分组、备注和收藏。',
          '全新字体预览工作台：支持直接浏览 TTF / OTF / WOFF / WOFF2 字体文件，同系列的不同粗细字重（如 Light、Regular、Bold 等）会自动合并在一起；鼠标移到左边字体系列上就能立刻热切换右侧预览效果，还支持自由打字试看、调字号行距字距、全字重同屏对比、深浅底色切换和一键系统安装。',
          '新增多种实用格式直看：支持 PDF 与 Adobe Illustrator（.ai）首页封面和直接翻阅；支持苹果 HEIC/HEIF 照片与常见相机 RAW 原片（CR2 / CR3 / NEF / ARW / DNG / RAF）预览，并在右侧自动显示相机、镜头、光圈、快门、ISO 等拍摄信息；支持 3D 环境贴图（HDR / EXR / TGA）360° 全景环视与曝光调节；支持 Word / Excel / PowerPoint 离线看正文与表格；支持 ZIP / CBZ 压缩包提取封面、直接翻页看图和搜索包内文件。',
          'AI 绘画参数查看：自动读取 SD / A1111 与 NovelAI 图片里的生成参数，在右侧信息栏展示提示词、模型、LoRA 与采样参数，支持一键复制提示词和完整参数，也支持直接搜索提示词找图。',
          '视频时间点笔记与音频波形条：给视频或音频写备注时可一键插入当前播放时间（如 01:25），点击备注或播放器下方的时间标签就能立刻跳回那一秒；音频预览升级为可视化波形进度条，拖动即可精准定位，并支持倍速、循环和音量调节。',
          '图片快速裁剪、旋转真正保存与多图拼参考图：看图旋转后可将结果真正保存到硬盘（支持另存副本或覆盖原图）；支持自由比例或 1:1 / 4:3 / 16:9 等常用比例快速裁剪；多选 2–16 张图可一键拼接为参考板、网格或横竖长图，自由调间距、圆角、背景色和排序并导出 PNG / JPG。',
          '浏览器插件升级（v1.2.0）：支持一键采集整篇网页文章，自动把正文和配图一起保存到本地 Markdown 文档里；插件设置新增「未选分组时按网站域名自动归组」开关，并自动写入来源网站标签，方便按来源筛选整理。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '右侧信息栏更智能：之前已经导入库里的老照片、AI 图片和字体文件，点开即可自动补齐拍摄信息与字体系列归并，无需重新扫描整个素材库。',
          'Markdown 文档直看本地配图：使用浏览器插件采集的图文文章，在软件里预览 Markdown 时可以直接显示本地保存的文章图片，离线也能完整阅读。',
          '压缩包翻页更顺手：看压缩包内图片时自动隐藏外层切图箭头防止按键重叠，并在压缩包顶栏加入上一页/下一页按钮。'
        ]
      }
    ]
  }),
  createEntry({
    version: '1.1.0',
    title: '更好用的快捷键与多选操作、界面全面提速、安装包更轻量',
    date: '2026-12-25',
    sections: [
      {
        category: 'feature',
        items: [
          '底部多选快捷条：在画布里选中 2 个及以上素材时，底部会浮出操作条，可直接对比、收藏、搜分组归类或移入回收站。',
          '补齐常用快捷键：支持 Ctrl + F 搜索（框内按 Esc 清空或退出）、回车打开预览、上下左右方向键选图、看图时 R / Shift + R 旋转、Delete 移至回收站。',
          '新增更新日志页面：在「设置 → 更新日志」里可按日期翻看每个版本的具体变化，并按「新增功能 / 体验优化 / 问题修复」彩色标签筛选。',
          '浏览器插件支持取消与重试：批量导入时可以随时取消，失败的项目会自动留着选中并支持一键重试；关闭弹窗再打开也能接着看进度。',
          '记住左右栏宽度：拖动调整左侧和右侧面板宽度后，下次打开软件会自动恢复。',
          '自动清理旧更新包：软件启动后会自动清掉已经安装过的旧版安装包和过期残留文件，省下磁盘空间。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '安装包明显变小：剔除了用不到的多国语言包和多余文件，安装版瘦身约 20 MB，便携版瘦身约 27 MB，下载和解压更快。',
          '启动与浏览更流畅：软件打开速度更快，极速搜图浮窗几乎秒开；大素材库翻页、筛选、切分组和拖动外观滑块都更跟手。',
          '多视频对比更轻松：同时播放多个视频时不再卡顿发烫，切出或关闭后立刻释放占用。',
          '大字号显示更完整：4K 屏幕调大字体后，卡片底部的文字高度会自动跟着变高，不再被截断。',
          '危险操作更安全：删除确认框默认选中「取消」且按回车不会误删；修改尺寸覆盖原图前会先弹窗二次确认；清理重复文件或迁移数据时不能误关窗口。',
          '插件采集体验更好：支持更多站点原图防裂图显示、端口冲突自动换用备用端口、同盘采集不写两遍文件，提示信息更清楚。',
          '界面文字更易懂：更新弹窗与更新日志全部改用彩色分类卡片展示，重点更清晰，普通用户一眼就能看明白。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复「我的收藏」取消收藏后可能白屏卡住的问题，现在会自动切到下一张或平滑返回列表。',
          '修复滚动加载很多素材后再切筛选条件，列表没有回到顶部或翻页失效的问题。',
          '修复部分网站（如 Pixiv、ArtStation、微博、X 等）抓取原图时偶尔出现找不到图片的问题，并修复 B 站切换视频后嗅探列表混入上一条视频的问题。',
          '修复启动时偶尔会把新建的同名普通分组误认成磁盘同步分组的问题。',
          '修复大批量移入回收站时偶发卡死或闪退的问题。',
          '修复长时间查看多个 3D 模型后电脑显存占用不断上涨的问题。',
          '修复自定义背景图文件失效时背景异常的问题，以及部分弹窗层级被提示条挡住的小瑕疵。'
        ]
      }
    ]
  }),
  createEntry({
    version: '1.0.0',
    title: '上线浏览器采集插件、16 项宫格对比、修改图片尺寸与自定义背景',
    date: '2026-12-06',
    highlightExtensionBanner: true,
    sections: [
      {
        category: 'feature',
        items: [
          '官方浏览器采集插件（Edge / Chrome 通用）：安装包自带插件文件夹，在「设置 → 浏览器插件」可一键打开并查看 3 步安装说明；支持右键多级归组采集、拖拽网页图片弹出底部多级归组条、整页批量抓取图片/动图/视频、B 站音画合并以及网页框选截图。',
          '图片与视频宫格对比（最多 16 项）：解除最多 4 项限制，支持选中 2–16 张图或视频一起对比，新增宫格排列（自动 / 2 列 / 3 列 / 4 列），4 项及以上自动排成宫格。',
          '修改图片尺寸：在右键菜单和右侧栏新增入口，支持指定宽高（锁定或自由比例）、按百分比缩放、限制最长边或最短边，并提供常用尺寸预设和「不放大原图」开关。',
          '自定义全局背景图：在「设置 → 外观与字体」或右键单张图片就能设为软件背景，自由调节不透明度（5%–100%）和模糊度（0–40）。',
          '更新后浏览器插件引导：升级到 1.0.0 首次打开时会高亮介绍浏览器插件，方便一键前往安装。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '批量删除速度大幅提升：在 Windows 上一次删除 10 个及以上文件时会打包送入回收站，删除过程更快（最高提速近 5 倍）。',
          '独立删除进度小浮窗：删除大量文件时右下角会浮出小卡片，实时显示已删除数量、总数和进度条。',
          '侧栏称呼更直白：把左侧栏的分类标题调整为「用户分组」和「索引文件夹」，含义一目了然。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复格式转换弹窗中画质滑块「90%」刻度位置偏左偏右不准确的问题，并补上常用画质快捷按钮。',
          '修复窗口右上角最小化、最大化按钮鼠标悬停时没有高亮反馈的问题。',
          '修复 Win11 云母透明皮肤在窗口最大化、还原或电脑休眠唤醒后偶尔变黑的问题。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.9.0',
    title: '子文件夹拼贴卡片、本地实体自定义分组与拖拽移动/复制询问',
    date: '2026-12-02',
    sections: [
      {
        category: 'feature',
        items: [
          '父分组子文件夹拼贴视图：点击有子分组的文件夹时，顶部会显示带 1–4 张缩略图封面的子文件夹卡片，支持直接点进浏览、拖入素材归类，并提供面包屑返回上一级。',
          '新建本地实体分组：新建自定义分组时可自由选择「仅在软件里分类」或「同时在硬盘建真实文件夹」；选择盘符根目录时会自动放进专属文件夹 user_costom_PrismVault 中，已有分组也支持一键转换。',
          '分组右键菜单：所有分组都可以右键打开对应电脑文件夹、复制路径、新建子分组、重命名改色、转为实体文件夹或删除。',
          '拖拽归组询问「移动 / 复制」：把素材拖到分组时，会弹窗让你选这次是移动还是复制，也可勾选不再提示并在设置里改默认方式。',
          '粘贴与拖放自动落盘：选中了本地实体分组时，按 Ctrl + V 粘贴或拖进来的文件会直接保存到该分组对应的硬盘文件夹里。',
          '多选与按导入时间排序：按住 Ctrl 可以同时勾选多个分组或多个文件夹合并查看；排序菜单新增「按导入时间」。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '左侧栏分区更清晰：用细线和小标题清楚分开「目录结构分组」「用户分组」和「索引文件夹」，找东西不费劲。',
          '全面梳理全软件提示文字：把生硬的说明改成更自然顺口的大白话。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复「已隐藏」和「离线 / 失效」页面顶部提示条在滚动时透明重叠的显示问题。',
          '修复早期版本生成的部分目录分组归属分类不准确的问题。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.8.0',
    title: '横竖对比布局、拖拽调整对比顺序与结构化分组目录同步',
    date: '2026-12-01',
    sections: [
      {
        category: 'feature',
        items: [
          '横竖双排与卷帘对比：图片和视频对比都可以切换横向并排或上下叠放；双图/双视频卷帘对比也支持左右或上下拖动，并能一键互换前后顺序。',
          '对比顺序自由拖排：进入对比时严格按你点击选中的顺序排列，按住画面底栏还能随时左右拖动调换位置。',
          '结构化分组可选同步电脑目录：在设置里打开开关后，按原文件夹生成的分组在新建、改名、拖动层级、归组或删除子分组时，会同步改动硬盘里的文件夹（默认关闭，普通分组不受影响）。',
          '分组同步说明提示：首次按目录生成分组时会弹出简短说明，侧栏标题旁也加了常驻小图标，鼠标放上去就能看当前是否开启同步。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复设置里「实时监听此目录变更」「最小化到托盘」「开机自启」「视频悬停预览」等开关提示文字和实际状态相反的问题。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.7.0',
    title: '多路视频同步对比、批量图片格式转换与看图复制画面',
    date: '2026-11-29',
    sections: [
      {
        category: 'feature',
        items: [
          '多路视频同步对比：选中多个视频按 C 键即可进入对比，支持同步或单独播放、卷帘对比、拖拽总进度条、左右方向键逐帧前后看、0.25x–2x 倍速、循环播放和单独开某一路的声音。',
          '批量图片格式转换：右键或右侧栏一键把常见图片（含 PSD / PSB / 矢量图）转成 JPG、PNG、WebP、AVIF、TIFF，可调画质、选透明转 JPG 的底色，并自动保留原分组和备注。',
          '看图直接复制画面：预览图片时按 Ctrl + C 或点工具栏按钮，就能把图片画面直接复制到微信或其他软件（拖选备注文字时依然正常复制文字）。',
          '一键清空备注：右键菜单和右侧栏新增清空单个或批量多个素材备注的按钮。',
          '移除剪贴板目录时的贴心询问：移除「剪贴板导入」文件夹时，可选择只从软件里移出还是顺便把文件扔进回收站，支持记住选择。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '多级「添加到分组」菜单更好点：靠近窗口边缘时会自动往内侧展开，不再飞出屏幕，还内置了快捷搜索框直达深层分组。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复半透明界面下右键菜单和弹窗偶尔被画布遮挡的显示问题。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.6.0',
    title: '导入更安全、大库翻页更快、中文文档防乱码与 3D/CAD 升级',
    date: '2026-11-24',
    sections: [
      {
        category: 'feature',
        items: [
          '搜索范围覆盖文档内容：顶部搜索框现在不仅搜文件名、路径和备注，还能直接搜到文本文件里的内容。',
          '并排对比支持单张独立缩放：对比多张图片时可以切换「独立视口」，单独放大某一张图看细节，也支持直接对比高清 PSD 设计稿。',
          '全库隐藏一键恢复：「已隐藏」页面顶部支持一键把所有隐藏的素材重新显示出来。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '大素材库更流畅：优化了按页加载、分组计数和预览连续翻页，显示真实素材总数。',
          '重复文件查找更精准：对大文件增加完整内容比对，确保找出来的确实是一模一样的文件。',
          '剪贴板导入更安全：同名冲突只对比导入目录里的文件，绝不误覆盖别的盘里的原文件；已在库里的文件直接原位归组不重复复制。',
          '大文件 PSD 与 3D/CAD 更稳：超大 PSD 打开更快不卡死，支持右键复制画面；3D 支持更多压缩模型，自动修正手机竖拍视频的画面比例。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复旧版中文文本和中文 CAD 图纸显示乱码的问题。',
          '修复极速搜图浮窗快捷键被其他软件占用时没有提示的问题。',
          '修复更新安装时后台托盘运行旧版可能来不及保存退出就强行关闭的问题。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.5.0',
    title: '直接拖出使用、极速搜图浮窗、按色找图与重复文件清理',
    date: '2026-11-23',
    sections: [
      {
        category: 'feature',
        items: [
          '原生拖出直接用：按住素材可以直接从软件里拖进 PS、Blender、CAD、微信聊天框或桌面，同时往左侧拖依然可以归组。',
          '全局极速搜图浮窗：在设置中开启并选好快捷键后，随时随地都能呼出悬浮搜索框，搜到素材直接拖出去或复制。',
          '按色找图与多维筛选：自动提取图片和视频的 5 个代表色（左键复制色号，右键搜相似配色），顶部可组合筛选颜色、横竖方构图、文件大小和是否有备注。',
          '细分格式与杂项屏蔽：点选左侧素材类型会自动展开你库里实际存在的具体格式；左侧新增开关一键屏蔽无关的系统杂项文件。',
          '我的收藏与重复文件清理：按 F 键一键收藏；跨盘符找出内容完全一样的重复文件，自动把分组、收藏和备注合并到保留的那份，多余文件安全移入回收站。',
          '多图对比、吸管取色与设封面：选中 2–4 张图按 C 键并排或卷帘对比；看图按 I 键屏幕取色；视频卡片悬停自动静音预览，还能把当前画面设为封面。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '后台队列可见：左下角实时显示缩略图和 3D 封面生成进度，软件常驻托盘时会定期安静检查新版本。',
          '分组可自由拖拽：左侧自定义分组支持拖动调整先后顺序和上下级关系。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.4.0',
    title: '后台托盘常驻、开机自启与打包版 CAD 预览修复',
    date: '2026-11-23',
    sections: [
      {
        category: 'feature',
        items: [
          '关闭最小化到系统托盘：点右上角关闭默认收到右下角托盘图标里后台运行，点击随时秒开，右键菜单可彻底退出，防止重复多开软件。',
          '开机自动启动：可在「设置 → 操作与交互」自由开关，配合托盘常驻，开机后安静在后台待命不打扰桌面。'
        ]
      },
      {
        category: 'fix',
        items: [
          '修复正式安装版打开 DWG / DXF 图纸时提示缺少组件、无法预览的问题。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.3.0',
    title: '3D 与 CAD 离线预览、四套背景材质与软件内免代理更新',
    date: '2026-11-23',
    sections: [
      {
        category: 'feature',
        items: [
          '3D 模型离线预览：支持 OBJ / FBX / GLB / GLTF / STL / PLY，可直接旋转缩放、切白模或线框、播动画并把当前角度设为封面。',
          'CAD 图纸离线预览：无需安装 AutoCAD 就能流畅查看 DWG / DXF 图纸，支持黑白和蓝图底色切换以及单个图层开关。',
          '四套外观背景材质：新增「棱镜流光」「Win11 原生云母」「谷歌柔彩」「经典纯色」，并重构左侧分组树视觉效果，支持搜分组和一键全部展开/收起。',
          '已隐藏视图与目录转分组：右键素材可暂时隐藏（随时恢复）；挂载的文件夹支持一键按目录层级生成多级分组。',
          '更省心的云更新：内置多条国内下载线路自动测速，支持断点续传，升级不再需要手动折腾网络。'
        ]
      },
      {
        category: 'improvement',
        items: [
          '透明图片预览自动垫上清晰贴合边缘的棋盘格底，看透明素材更直观。',
          '右键「添加到分组」改为横向展开滚动菜单，并支持直接新建分组。',
          '优化软件打开速度、列表滚动流畅度与目录扫描效率。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.2.0',
    title: '软件内检查更新、剪贴板多文件导入与 Eagle 素材库迁移',
    date: '2026-11-23',
    sections: [
      {
        category: 'feature',
        items: [
          '软件云更新：自动检查新版本，区分安装版与便携版，支持软件内直接下载并引导完成升级。',
          '剪贴板与拖放多文件导入：按 Ctrl + V 粘贴截图/复制的多个文件或文件夹，也可以直接拖进窗口；遇到同名文件会弹出左右缩略图对比，让你选替换、跳过还是都保留。',
          'Eagle 素材库无损迁移：直接导入 Eagle 资源库，完整保留原有的多级分组、标签、备注、来源链接和原始时间，自动过滤缩略图与回收站文件。',
          '中间一体化内嵌预览：双击或按空格直接在主界面中间查看图片、PSD、视频、音频、文档和 PDF，两侧栏不消失，可边看边写备注。'
        ]
      }
    ]
  }),
  createEntry({
    version: '0.1.0',
    title: 'PrismVault 棱镜匣首次发布',
    date: '2026-11-23',
    sections: [
      {
        category: 'feature',
        items: [
          '跨盘符零复制挂载：直接管理电脑多个盘符里的文件夹，不复制、不改动原文件；移动或改名后还能靠内容识别自动找回。',
          '多类型素材浏览：支持图片（含 PSD / PSB）、视频、音频、文本与 PDF，提供瀑布流和等比网格两种视图以及卡片大小调节。',
          '基础分组、搜索与备注：支持多级自定义分组、按素材类型和关键词检索，以及每份素材独立编写 Markdown 备注。',
          '深浅色主题与 4K 适配：提供深色和浅色界面，支持调整全局字号和字体，高分屏阅读清晰舒适。'
        ]
      }
    ]
  })
]

export const VERSION_CHANGELOGS: Record<string, VersionChangelogEntry> = Object.fromEntries(
  ALL_CHANGELOG_ENTRIES.map((entry) => [entry.version, entry])
)

export function getChangelogForVersion(version: string): VersionChangelogEntry | null {
  const clean = version.trim().replace(/^[vV]+/, '')
  return VERSION_CHANGELOGS[clean] ?? null
}
