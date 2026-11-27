# Calltree Notes

本地树形笔记应用，适合整理源码调用链、知识大纲等内容。每篇笔记由两个同名文件组成：JSON 文件保存元数据，Markdown 文件保存纯文本大纲。

## 启动

需要 Node.js 18 或以上：

```bash
npm install
./scripts/start.sh
```

浏览器打开 `http://127.0.0.1:3000`。端口被占用时可使用 `PORT=3001 ./scripts/start.sh`。服务只监听本机，按 `Ctrl+C` 停止。也可直接运行 `npm start`。

也可在另一个终端停止服务：

```bash
./scripts/stop.sh
```

停止自定义端口的服务时使用相同的端口，例如 `PORT=3001 ./scripts/stop.sh`。停止脚本依赖 Linux 的 `/proc` 文件系统。

笔记默认保存在项目的 `data/` 目录，可通过 `NOTES_DIR=/path/to/notes ./scripts/start.sh` 指定其他目录。首次启动时会创建一篇 Spring 示例笔记；删除它后不会自动重新创建。请自行备份笔记目录。

## 数据文件格式

每篇笔记由两个同名前缀的文件组成，放在同一个数据目录中，文件名格式为 `序号_标题`。序号从 `001` 开始递增，至少保留三位；删除笔记后不会重复使用已分配的序号。目录中的 `.last-id` 文件记录已分配的最大序号，备份时请一并保留。同一个数据目录同时只能由一个服务进程写入。

缺少 `.last-id` 时，应用会根据现有笔记文件确定最大序号。若目录中还存在旧的 `.allocated-<序号>` 标记，服务将拒绝启动；请从备份恢复 `.last-id`，以免重复使用序号。

标题中的空格、连字符、换行和文件名非法字符替换为下划线，过长的标题部分会截短；笔记标题本身不会改变。修改标题并保存后，两个文件会同步重命名。

### 元数据文件

文件名：`001_Spring_容器启动流程.json`

```json
{
  "id": "001",
  "title": "Spring 容器启动流程",
  "updatedAt": "2026-11-27T04:30:00.000Z",
  "details": {
    "source": "Spring Framework 5.3.39, jdk8"
  }
}
```

字段说明：

- `id`：笔记的递增序号，是元数据和正文文件的共同前缀。
- `title`：笔记标题。
- `updatedAt`：最后保存时间，使用 UTC 的 ISO 8601 时间格式；界面按浏览器所在时区显示。
- `details.source`：源码版本，由用户填写，默认为空，不会自动识别。

### 正文文件

文件名：`001_Spring_容器启动流程.md`

正文文件只保存纯文本大纲，不包含 JSON 包装或 Markdown 标题：

```text
- AnnotationConfigApplicationContext(AppConfig.class) # 创建应用上下文
  - this()
    - GenericApplicationContext()
      - beanFactory = new DefaultListableBeanFactory()
    - new AnnotatedBeanDefinitionReader(this)
      - registerAnnotationConfigProcessors(registry)
        - registerPostProcessor(...)
          - registry.registerBeanDefinition(...)
            - beanFactory.registerBeanDefinition(...)
              - beanDefinitionMap.put(...)
  - register(AppConfig.class)
  - refresh() // 刷新容器
    - invokeBeanFactoryPostProcessors(beanFactory)
    - finishBeanFactoryInitialization(beanFactory)
```

正文格式规则：每个节点以 `- ` 开头，每一级使用两个空格缩进；允许多个根节点和空行，不允许跳过层级或使用空节点。JSON 和 Markdown 文件必须使用相同的序号及安全标题，删除笔记时两个文件会一起删除。

节点文字后可用空格或制表符分隔 `#` 或 `//` 添加行尾注释；从第一个标记到行尾都属于注释，例如 `- refresh() // 刷新容器`。注释保留在正文中，属于所在节点，不计为单独的节点。标记前没有空白时仍为普通文字，例如 `C#` 和 `https://example.com`；节点开头的标记也视为普通节点文字。大纲视图会以较淡的颜色显示注释。

## 使用

- 左侧新建、搜索和切换笔记；编辑后点击右上角「保存」。
- 顶部可切换只读或编辑模式，默认只读；新建笔记时自动进入编辑模式。切换模式保留未保存的修改。
- 在标题之后查看笔记属性；只读模式下源码版本按 `·` 或逗号分隔为胶囊标签，窄屏时自动换行。编辑模式下可修改标题和源码版本，修改后需手动保存。
- 大纲视图中点击箭头展开或收起；点击节点文字编辑，使用节点右侧按钮添加子节点或删除节点。
- 点击节点行可选中节点；工具栏的「收起其他节点」会展开选中节点及其祖先，收起其他节点。也可通过 Tab 聚焦节点行，按回车或空格选中。
- 大纲视图工具栏可搜索当前笔记的节点，包括已收起的节点。结果显示父级路径；选择结果会展开相关层级并定位到节点。搜索框按回车可选择首个结果，按下方向键可进入结果列表，按 Esc 关闭搜索。
- 文本编辑视图可粘贴大纲，每行以 `- ` 开头，每一级使用两个空格缩进；空行会被忽略。
- 支持多个根节点。文本格式有误时会显示行号，修正后才能保存或切回大纲视图。
- 通过笔记列表中的删除按钮删除整篇笔记及对应的两个文件。
- 右上角可切换浅色和暗色主题，选择保存在当前浏览器中。

保存是手动操作。切换笔记前，未保存的修改会在应用内提示确认；刷新或关闭页面不会提示，请先保存。应用面向本地单人使用，同一笔记在多个窗口同时编辑时，后保存的内容会覆盖先前的内容。

## 测试

```bash
npm test
```
