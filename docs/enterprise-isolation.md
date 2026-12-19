# 8HCDSH 企业版：与公开版并存、导入及上游同步

企业版 2.1.1 继续从 `dsh-plugin-desktop/` 构建 Windows x64 安装包。此次同步至上游 `04190576b6`，企业 Stable 仍使用 DSH `0.2.1-rc.3`。上游已停止维护 Stable，根目录默认的开发入口会启动 Next。维护企业版请使用 `dsh-plugin-desktop` 工作区，单独核对企业插件和更新源。参阅 [2.1.1 构建记录](releases/2.1.1.md)和 [2.1.0 发布记录](releases/2.1.0.md)。

## 独立身份与目录

| 项目 | 8HCDSH 企业 Stable | 公开版 Stable |
|---|---|---|
| 应用、程序及快捷方式名称 | `8HCDSH Desktop` | `DSH Desktop` |
| 应用 ID / 安装器身份 | `com.chinabeego.8hcdsh.desktop` | `ai.deepseek.dsh.desktop` |
| 默认 Harness Home | `%USERPROFILE%\.8hcdsh` | `%USERPROFILE%\.dsh` |
| Electron 数据目录 | `%APPDATA%\8HCDSH Desktop` | `%APPDATA%\DSH Desktop` |
| 自定义 Home 环境变量 | `H8CDSH_HOME` | `DSH_HOME` |
| 默认本机端口 | `44120`，冲突后顺延 | 依公开版设置 |
| NSIS 产物前缀 | `8HCDSH-Desktop-` | `DSH-Desktop-` |

macOS/Linux 的 Harness Home 同样为 `~/.8hcdsh`；Electron 数据位于系统 Application Support/XDG 配置目录下的 `8HCDSH Desktop`。

Profile 名称继续用 `desktop`，但完整位置变为 `.8hcdsh/profiles/desktop`。模型、凭据、插件配置、会话、Profile 的 `node_modules` 和安装索引均随独立 Home 分开。浏览器 Cookie、扫码会话、日志、恢复检查点、安装 ID、更新下载状态随独立 Electron 数据目录分开。

入口不会继承公开版 `DSH_HOME`，也不会因发现旧 `.dsh` 而回退。主进程选定企业 Home 后，把同一个路径传入 Host、内置终端和私有 CLI，并设置内部 SDK 要求的 `DSH_HOME`。因此 Sub2API、IM、搜索和内部市场继续沿用 SDK 的配置接口，实际读写位置属于企业版。

企业 Home 在 SDK 读取用户 `.env` **之前**确定，避免先读取公开版的 Key/代理配置。启动环境快照和 Host 序列化同时固定 `DSH_HOME`、`H8CDSH_HOME`；Safe Mode 使用自己的临时 Home，退出时恢复原环境。内置 CLI 的 `dsh` shim 只作用于应用管理的终端，不安装覆盖公开版的全局命令。

`H8CDSH_HOME` 必须为绝对路径。环境变量、恢复页和设置中的数据目录选择均拒绝与 `.dsh`、`.dsh-beta`、`.dsh-next` 重叠的路径，包含它们的父目录、子目录及 junction/符号链接别名。自定义路径也应专供企业版，勿在公开版中手动选择同一目录。

## 旧版本数据导入

旧企业安装曾与公开版使用同一身份，无法仅凭 `.dsh` 判断其中的数据归属，因此不自动搬迁或合并。新旧程序可并存，安装器会拒绝覆盖包含公开版或旧共享身份程序的目录。

Windows 交互式安装选“仅为当前用户安装”时，若检测到 `%USERPROFILE%\.dsh` 有旧数据、`.8hcdsh` 尚为空且未设置自定义 Home，安装器会询问是否复制。确认前关闭旧版 DSH。源目录保留，已有企业数据不会被覆盖。

安装后的企业版在启动 Host 前检查可迁移的旧版工作区与会话。工作区按目录去重，旧会话按会话 ID 去重并关联到当前企业版对应工作区。已经使用上一版导入过项目的用户也会收到会话补迁提示。迁移复制兼容的会话日志及本地附件，并保留对应的归档、置顶状态和已有企业会话。原版项目文件、插件和 API Key 保留在原处。选择“下次再说”可在下次启动时重新决定。需要连同旧版配置做完整快照时，使用安装器或下述命令导入到空目录。

从公开版复制 Profile 时，导入器会复制内部插件归档，但跳过 `node_modules`。因此首次启动必须先修复并安装 Profile 依赖，再解析插件 bundle。启动阶段会把仍指向旧 `.dsh/profiles/.../.dsh-internal-artifacts/*.tgz` 的绝对 `file:` 依赖改写为当前企业 Profile 内的相对归档路径；只有目标目录中确实存在的普通归档文件才会改写。随后由应用内置 pnpm 执行一次依赖迁移，并检查安装元数据兼容性，通过后才继续加载插件。若迁移失败，启动会显示依赖迁移错误并进入恢复流程，保留导入数据供诊断，不应手动复制旧 `node_modules`。

手动导入前关闭使用源、目标数据的 DSH 程序，并自行保留源目录备份。在 `dsh-plugin-desktop` 下用 Node 22.19+ 或 24 执行：

```powershell
# 只统计和检查，不创建目标，不显示 Key 内容
corepack yarn enterprise:import --from "$env:USERPROFILE\.dsh"

# 审阅预览后复制到默认独立 Home
corepack yarn enterprise:import --from "$env:USERPROFILE\.dsh" --apply

# 也可指定一个专用的空目标，并用 H8CDSH_HOME 配置企业版
corepack yarn enterprise:import --from "D:\legacy-dsh" --to "D:\8hcdsh-data" --apply
```

目标必须不存在或为空；不会覆盖已使用的新企业目录。复制包括源中的配置、凭据和会话数据，排除 `node_modules`、旧模块投影、运行锁、编译缓存和符号链接。导入在目标同级临时目录完成后再改名生效，源目录始终只读。`.8hcdsh-import.json` 记录导入来源和时间。凭据属于敏感文件，备份及导入目录仅应由该用户访问。

导入的是历史快照，插件运行时需要由新版重新准备。含绝对路径、外部服务地址或 `file:` 插件依赖的自定义配置，需要管理员检查后使用。导入不会复制 `%APPDATA%\DSH Desktop` 的 Cookie、更新状态和旧 Electron 检查点，扫码需要重新进行。

首次启动的桌面设置完成后可直接进入主界面。在左下角“设置”菜单选择“登录 8号仓 Token 工厂”会开启内置钉钉扫码，按账号分组权限配置可用模型。手动 Key 配置也可在 Token 工厂面板中完成。

## 企业功能及上游合并边界

- 产品身份常量在浏览器安全的 `src/enterprise-identity.ts`，文件系统边界在仅供 Host 使用的 `src/enterprise-home.ts`；打包身份在 `package.json` 的 `build` 中，须同步修改并运行回归测试。
- `src/desktop-channel-home.ts` 负责入口 Home；`src/desktop-data-directory.ts` 保护设置/恢复页的目录切换；`src/desktop-cli.ts` 与终端 shim 保持选定 Home 一致。
- Sub2API、IM、搜索仍是独立插件依赖；主进程向它们提供选定的企业 Home。不要在插件中硬编码某个 Windows 用户目录。
- `dsh-community-market/` 保留企业私有目录、逐版本审核和私有制品安装实现。此次没有用上游公共市场的新插件管理实现覆盖它；其 SDK 及测试应随企业 Stable 一起验证。
- 企业更新只访问既有 `tokenapi.chinabeego.com:9443/guide/dsh-desktop/` 源，不接受公开版 Next 作为 Stable 的升级替代。服务地址不包含发布凭据；服务器账号及密钥继续放在被 Git 忽略的本地配置中。
- `dsh-plugin-desktop-beta/` 已按上游切换为 Next 架构，不再把旧 Stable 源文件复制进去。根 `check:desktop-variants` 比较的是上游 Beta/Next 配对。

后续同步流程：

1. 检查工作区与现有提交，先提交企业改动，保留可回退基线；生成产物、临时缓存和服务器配置不得加入提交。
2. `git fetch --multiple --prune upstream origin`，在 `codex/` 集成分支合并 `upstream/master`；更新 submodule 只跟随上游 pin，不修改 submodule 源码。
3. 先处理运行时与依赖版本，再检查企业身份、Home/CLI、默认插件及更新源。私有市场的 API 变化必须人工适配，不能直接选公共实现覆盖。
4. `corepack yarn install` 后确认锁文件；运行 Stable 的构建、类型检查、相关测试、企业隔离与导入测试，以及 `corepack yarn check:desktop-variants`。涉及内部市场时同时构建和检查它。
5. 本机并存验收：公开版和企业版同时启动；确认安装目录、进程、端口、Home、模型配置、插件目录、Cookie 和更新源分别独立；验证扫码及私有插件安装。
6. 需要发布时再确定企业版本、刷新 AA/市场发布依赖、打 NSIS 并校验，最后按单独授权上传更新源。不要因为仅同步代码就提升版本号。

本次调整没有修改本机已安装软件的数据，也没有执行真实旧 Home 导入。

## 本次运行时适配补丁

Stable 的运行时版本已变化，旧版本的补丁不能仅靠保留文件自动生效。此次在根 Yarn resolutions 中对 `0.2.1-rc.3` 显式挂载：

- `dsh-agent-loop-empty-tool-guard.patch`：空工具名/ID 防护、工具参数单次修复及回合熔断。
- `dsh-session-v3-empty-tool-repair@0.2.1-rc.3.patch`：在 V3→V4 转换之前修复历史工具调用身份，保持调用、结果及流式记录配对；源会话文件由上游迁移机制保留。
- `dsh-client-connection-webserver-inject@0.2.1-rc.3.patch`：Connection 服务通过自己的注入上下文持有 WebServer，在调用方的生命周期中注册通道，避免旧插件因服务访问上下文变化而无法启动。非 Web Profile 仍可启动 Connection。

这些补丁仅挂载到企业 Stable 的 SDK 版本。后续升级 SDK 要重新验证是否仍需要、能否应用及对应回归用例，不能把 Stable 补丁直接覆盖 Beta/Next 的新版本。

私有市场的浏览器测试与其 client 构建一致使用 `skipLibCheck`，只跳过 SDK 自身声明文件的内部一致性检查（rc.3 的 workspace.toast 声明残留）；企业源码与测试代码仍完整检查类型。

## 2026-11-12 验证记录与发布边界

本次仅同步和修改源码，版本保持 `2.0.29`；没有生成新 NSIS，也没有推送或上传发布，没有导入真实用户数据。

已完成：企业 Stable 构建与类型检查、私有市场构建与类型检查、Beta/Next 360 个共享文件一致性检查、运行时依赖闭包检查，以及 Profile 启动/HMR 冒烟检查。分批回归包含：

- 身份、独立目录、显式导入、CLI/终端、NSIS 配置和更新源：218 项通过。
- 包管理器、恢复卸载及 Profile 子进程：32 项通过。
- 更新环境隔离后的启动、冷启动 Host、生命周期、配置快照及导入：95 项通过。
- 私有市场 Host/Client/安装相关用例：35 项通过。
- 空工具调用和历史损坏会话修复：6 项通过。

以上批次有用例重叠，不相加作为总数。详细 JSON/日志在外层工作区 `.release-verification/enterprise-20261112-*`，不作为发布产物或源码加入 Git。

完整上游测试集尚未全绿：仍包含 Windows 无法解析的 POSIX `file:///profiles/...` 夹具、Windows 与 macOS 路径断言、NTFS 上的 Linux 执行位测试；新公共市场的 `market-plugin-manager-integration` 仅提供 `pluginManager`，不符合此企业私有市场保留的 Desktop 适配器契约，该测试也未通过，未禁用。不能用上述分批通过代替完整发布门禁或本机图形界面的并存验收。

`verify:notices` 实际被 `@tencent-connect/qqbot-connector` 的 `UNLICENSED` 元数据阻止，尚未生成新的第三方许可清单。需要先取得明确可再分发的版本/许可，或明确移除对应 QQ 能力及依赖后重新验证；不能只放宽许可白名单。根 Yarn 还会报告私有 Stable 市场在公开 Beta/Next 中的 SDK peer 版本警告；本次企业交付目标仅为 Stable。

后续对外发布前必须解决许可阻塞、完成适用的发布门禁，并实机验证公开版与企业版并存、扫码登录和私有插件安装。本次结果不代表已经完成新的安装包发布验收。2.1.0 本地内部验证构建沿用仓库已有的内部许可检查选项，具体输入、限制和产物记录见 [2.1.0 构建说明](releases/2.1.0.md)。
