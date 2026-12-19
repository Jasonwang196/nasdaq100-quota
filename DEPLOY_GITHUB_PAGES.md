# 部署到 GitHub Pages

本目录已经是可直接发布的静态站点：根目录含 `index.html`、`style.css`、`app.js`、`data.js`、`.nojekyll`，无需构建、无需服务器。
（该目录已执行 `git init` 并完成首次提交，当前分支 `main`。）

## 方式 A：网页上传（最省事，不需要装 git）

1. 登录 GitHub → 右上角 **+** → **New repository**
   - Repository name：`nasdaq100-quota`（也可用其它名字，见下方说明）
   - 可见性选 **Public**（免费账号的 GitHub Pages 要求公开仓库；私有仓库 Pages 需付费计划）
   - 不要勾选 Add a README / .gitignore / license（避免生成多余文件）
   - 点击 **Create repository**
2. 在新仓库页面点 **uploading an existing file**
   把本目录里的 `index.html`、`style.css`、`app.js`、`data.js`、`.nojekyll`（可连同 `README.md`、`DEPLOY_GITHUB_PAGES.md`）一起拖进去 → **Commit changes**
   ⚠️ 文件必须放在仓库**根目录**（不要多套一层文件夹）
3. 仓库 **Settings → Pages**
   - Build and deployment → Source：`Deploy from a branch`
   - Branch：`main` / `(root)` → **Save**
4. 等待 1–3 分钟，刷新 Settings → Pages，顶部出现
   `Your site is live at https://<你的用户名>.github.io/nasdaq100-quota/`
5. 打开该地址验证（见文末"部署后检查"）

> 仓库名若叫 `<你的用户名>.github.io`，地址就是 `https://<你的用户名>.github.io/`（用户站点）；
> 其他名字则是 `https://<你的用户名>.github.io/<仓库名>/`（项目站点）。两种都能用，页面全部采用相对路径，不依赖域名根。

## 方式 B：命令行（本目录已初始化好 git 仓库并完成首次提交）

1. 先在 GitHub 网页 **New repository** 创建空仓库 `nasdaq100-quota`（Public，不要初始化 README）。
2. 在本目录打开 PowerShell，执行：

   ```powershell
   git remote add origin https://github.com/<你的用户名>/nasdaq100-quota.git
   git push -u origin main
   ```

   首次 push 会弹出浏览器登录 GitHub（或要求用户名 + Personal Access Token）。
   若提示远端默认分支不是 main：先 `git branch -M main` 再 push。
3. 同样到 **Settings → Pages** 选 `main` / `(root)` → **Save**。
4. 等 1–3 分钟访问 `https://<你的用户名>.github.io/nasdaq100-quota/`。

## 部署后检查

- 打开线上地址，应看到三个 Tab 按钮统计：**¥180/日（指数）+¥35/日（ETF联接）=¥215/日**、**¥280/日**、**¥495/日**（实时额度随打开时刻会变）。
- 顶部"限额/申购状态更新"时间应为当前时间；说明浏览器已成功从 `fund.eastmoney.com` 拉到实时数据。
- 支付宝/蚂蚁状态若刷新失败，会自动使用内置快照，页面有"快照"标记，不影响其他数据。
- 首次部署后若 404：确认文件在仓库根目录、Settings→Pages 的分支是 `main` / `(root)`、再等 1–3 分钟并强制刷新（Ctrl+F5）。

## 说明与维护

- **纯静态**：GitHub Pages 只托管 HTML/CSS/JS。页面在访客浏览器里直接向天天基金（JSONP）取实时限额，并经公共 CORS 代理尝试刷新蚂蚁状态；GitHub 不转发数据。
- **每位访客的数据互相隔离**：手动编辑、正常申购开关、自动刷新间隔保存在各自浏览器的 `localStorage`，不会影响其他人。
- **更新数据**：实时额度/状态会自动刷新，无需操作；若要更新名单快照、内置修正值、综合费率，请改仓库里的 `data.js` → Commit → Pages 约 1 分钟后自动重新发布。
- **HTTPS**：GitHub Pages 默认提供 HTTPS，页面里的数据接口与脚本均为 HTTPS，可直接使用；也可在 Settings → Pages → Custom domain 绑定自己的域名（建议勾选 Enforce HTTPS）。
- **公开性**：仓库与页面为公开内容，页面只展示公开的基金数据，不含任何个人或密钥信息。
- 若仓库/页面以后不再使用：Settings → Pages 关闭，或删除仓库即可。
