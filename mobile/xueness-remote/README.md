# Xueness 遥控（安卓）

用手机控制电脑上的 Xueness：模型、插件和工作区都在电脑上运行，手机输入、查看与审批。手机界面由电脑上的 Xueness 提供（「手机遥控」插件，核心仓库 `ts/plugins/phone_remote`），这个 App 只是一个精简的外壳：

- **配对**：扫描电脑「设置 → 手机遥控」里的二维码（或粘贴配对链接）。二维码里有一次性配对码、电脑的地址和证书指纹，5 分钟内有效。
- **保存凭证**：设备令牌用 Android Keystore 里的密钥加密保存；应用关闭了系统备份与设备迁移复制。
- **只认这台电脑**：与电脑之间走 HTTPS，电脑的证书是自签的，App 只接受配对时记下指纹的那张证书。
- **选择地址**：先试局域网地址，连不上再试 Tailscale 地址。
- **拍照与相册**：页面要照片时，App 调用相机或系统相册。
- **连接信息（1.1 起）**：手机页自己显示连着哪台电脑、走哪个地址，App 的状态栏和底色跟着页面走。电脑上的 Xueness 较旧时，页面不会告诉 App 这些，App 仍保留顶部那一条和里面的「管理」。
- **应用内更新**：启动/回到前台时（每 6 小时最多自动检查一次，也可在手机页「电脑」里打开 App 菜单、旧版页面顶部的「管理」菜单或 App 首页手动点「检查更新」）从本仓库 GitHub Releases 检查 `xueness-remote-vMAJOR.MINOR.PATCH` 版本。只信任 GitHub 官方 HTTPS 域名，下载前校验 SHA-256、包名、版本号及与当前应用一致的发布签名，校验通过后直接拉起系统安装器原地覆盖升级。

扫码用 [zxing-android-embedded](https://github.com/journeyapps/zxing-android-embedded)（Apache-2.0），不依赖谷歌服务。

## 电脑端

1. 在 Xueness「设置 → 插件」里启用「手机遥控」（依赖「桌面端」）。
2. 打开「设置 → 手机遥控」，确认手机入口已开启（默认 HTTPS 端口 18430）。Windows 第一次会询问是否允许网络访问：只勾选「专用网络」。
3. 点「生成配对二维码」，用手机扫码。

出门在外请让电脑和手机登录同一个 Tailscale 账号，不要在路由器上把端口映射到公网。手机丢失或换机时，在电脑「手机遥控」里移除它，令牌立即失效。

## 构建

需要 JDK 17、Android SDK（platform android-34、build-tools 34.0.0）。

```sh
cd mobile/xueness-remote
./gradlew assembleRelease      # Windows: gradlew.bat assembleRelease
```

发布签名用的密钥只放在维护者电脑上：`~/.xueness-release/xueness-remote.properties` 写明 `storeFile`、`storePassword`、`keyAlias`、`keyPassword`（也可用环境变量 `XUENESS_REMOTE_KEYSTORE_PROPS` 指向别处）。没有这个文件时只能构建 debug 包。**一定要一直用同一个密钥签名**：签名不同的新版本无法覆盖安装，只能卸载旧版重装。

## 发布手机端更新

1. 递增 `app/build.gradle` 中的 `versionCode` 与 `versionName`（例如 `2` / `1.0.1`），运行 `./gradlew assembleRelease` 生成签名后的 Release APK，重命名为 `xueness.apk`。
2. 计算 SHA-256 写入 `SHA256SUMS.txt`（格式：`<64位小写hex>  xueness.apk`），在 `xuediner-source/xueness-marketplace` 创建正式 Release（tag 为 `xueness-remote-v1.0.1`）并上传 `xueness.apk`（推荐同时上传 `SHA256SUMS.txt`）：
   ```sh
   gh release create xueness-remote-v1.0.1 xueness.apk SHA256SUMS.txt --repo xuediner-source/xueness-marketplace --title "Xueness 遥控 v1.0.1" --notes "更新说明"
   ```
3. 已安装旧版签名 APK 的手机打开 App 或点「检查更新」即可收到弹窗，一键下载校验并覆盖升级。
