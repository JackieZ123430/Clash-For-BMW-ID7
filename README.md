# Clash For BMW ID7

适用于 BMW MGU ID7（x86‑64 Linux）的原生 Clash 控制应用。应用通过 iDrive 的 OAP 画布绘制，并通过车机回环地址控制 Mihomo。全屏界面提供代理总开关、流量图、代理选择、配置导入和实时日志，保留 BMW 顶部状态栏。

## 安装并运行

1. 通过 MGU Store 或 mgu-deploy 安装 clash_bmw_id7@0.3.0.tgz。发布包省略 BMW OAP SDK，安装器需要从同一台车机已有的合格 SDK donor 准备依赖。该流程复用公开 ID7 App Kit。
2. 在 SSH 终端将 Clash-For-BMW-ID7-runtime-0.3.0.tar.gz 解压至可执行分区，例如 /tmp。目标目录需要允许 Uplink 的专用 UID 遍历。「一键测速」需要 0.3.0 运行时。
3. 进入 clash-bmw-id7 目录，在前台运行下方的启动命令。这需要已有的 MGU Uplink 和有效的 IPv4 租约。已经有合适出网环境时，可以加上 local 参数。
4. 从 ID7 的已安装应用打开 **Clash For BMW ID7**。启动程序会自动将本机控制权限配对给该 OAP 应用。

```sh
sh start-native.sh
```

总开关控制 127.0.0.1:17890 的 HTTP 和 SOCKS5 入口。关闭时断开现有代理连接，保留 App 管理通道，并将开关状态写入当前配置。「总览」显示最近 60 秒的上下行图、实时速率和本次内核运行期间的累计流量。当前版本的配置默认关闭 TUN。前台按 Ctrl+C 会停止运行时。放在 /tmp 的试运行会随车机重启清除。

## 导入

- 中控的「导入配置」可输入 HTTPS 的 Clash YAML 订阅，或 HTTP、HTTPS、SOCKS5 单节点地址。单节点地址需要写端口。带路径或查询参数的 HTTPS 地址作为订阅处理。
- 本机已有 YAML 时，在已认证的终端运行下方命令。传入单独的减号可从标准输入读取。URL 和代理凭据留在台架本机。
- 导入读取 Clash YAML 中的 proxies 列表。成功时替换本应用的代理列表，保留 DIRECT 和 REJECT。Mihomo 先验证候选配置，再热加载。订阅需要通过现有的出站配置访问。
- 在「代理节点」里点选导入的节点。「实时日志」会显示随后产生的 Mihomo 请求日志。
- 在「代理节点」点「一键测速」，用 Mihomo 逐个探测已导入节点到 Cloudflare HTTP 204 探测地址的延迟。每个节点最多等待 4 秒，页面显示毫秒数或「不可达」，当前出口保持原选择。

```sh
node import-profile.js /path/to/profile.yaml
```

## 构建和许可

```sh
python tools/build.py --out dist
python tools/build_runtime.py --mihomo ./mihomo --js-yaml ./js-yaml-4.1.1.tgz --ws ./ws-7.5.10.tgz --out dist
```

OAP 构建可用 --kit 传入已下载的同一 SHA‑256 App Kit 源码包。--sdk 仅用于带合法本地 donor 的私有台架测试。运行时构建接收官方 Mihomo v1.19.34 Linux amd64-v1 二进制和两个 npm 源码压缩包，脚本验证固定摘要。 [Mihomo v1.19.34](https://github.com/MetaCubeX/mihomo/tree/v1.19.34)

画布、触摸和旋钮集成采用 ID7 App Kit。全宽布局适配参考 MGU Browser 的 MIT 实现，许可留在 LICENSE.mgu-browser。Mihomo 二进制继续适用 GPL-3.0，许可在 LICENSE.mihomo。 [ID7 App Kit](https://github.com/cauliflowermossgrape/idrive7-apps) · [MGU Browser](https://github.com/pllanaio/mgu-browser)

车机入口使用 Dreamacro 设计的 Clash 原版标志。原图、尺寸调整说明及 GPL 许可见 [图标署名](artwork/NOTICE.md)。

中文字形使用预生成的 Noto Sans CJK SC 图集，许可随 App Kit 放在 `javascript/kit/fonts/OFL-NotoSansSC.txt`。维护图集时可用 Pillow 和 fontTools 运行 `tools/bake_cjk.py`，传入原字体、App Kit 的 `diagnostic-zh-CN.json` 和 `artwork/cjk.json.gz` 输出路径。原字体 SHA-256 为 `2c76254f6fc379fdfce0a7e84fb5385bb135d3e399294f6eeB6680d0365b74b`。 [Noto CJK](https://github.com/notofonts/noto-cjk) · [字体源文件](https://mirrors.nju.edu.cn/CTAN/fonts/notocjksc/NotoSansCJKsc-Regular.otf)
