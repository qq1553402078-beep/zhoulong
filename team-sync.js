(() => {
  const endpoint = 'https://zhoulong-studio-sync.pages.dev/sync';
  const scopes = {
    tasks: 'studio-ops-v1',
    rest: 'studio-ops-rest-v1',
    daily: 'studio-ops-daily-output-v1',
    monthly: 'studio-ops-monthly-output-v1',
    management: 'studio-ops-management-v1',
    settings: 'studio-ops-settings-v1',
    requests: 'studio-ops-requests-v1'
  };
  const cacheKey = 'studio-team-sync-baseline-v1';
  const codeKey = 'studio-team-access-v1';
  const SNAPSHOT_KEY = 'studio-team-snapshot-v1';   // 本机历史快照：数据被云端改写前自动留底
  const SNAPSHOT_MAX = 5;                            // 保留最近 5 份，够回滚且远低于浏览器容量
  const read = (storage, key, fallback) => {
    try { return JSON.parse(storage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  };
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  // 管理后台上传的照片以 base64 存在设置里，一张图可达 650KB；服务端单请求上限约 300KB。
  // 图片可能藏在数组里（gallery[].src），必须递归清理所有层级，否则仍会 413。
  // 清理只影响上传副本，本机数据不动；云端写回时再把大图按原路径恢复。
  const BIG_FIELD = 120000;
  const isBig = value => typeof value === 'string' && value.length > BIG_FIELD;
  const stripBigDeep = value => {
    if (isBig(value)) return '';
    if (Array.isArray(value)) return value.map(stripBigDeep);
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).forEach(k => { out[k] = stripBigDeep(value[k]); });
      return out;
    }
    return value;
  };
  const restoreBig = (target, pairs) => {
    pairs.forEach(([path, value]) => {
      let node = target;
      for (let i = 0; i < path.length - 1; i++) {
        const key = path[i];
        if (node[key] == null || typeof node[key] !== 'object') return;
        node = node[key];
      }
      if (node && typeof node === 'object') node[path[path.length - 1]] = value;
    });
    return target;
  };
  // 压缩后的图约 60KB，单张能同步；但多张累加仍可能超过服务端上限。
  // 总量预算：超限时把最大的图片字段让位（置空），保证请求永远不超；本机图片在 apply 时恢复。
  const SYNC_BUDGET = 360000;
  const isImage = value => typeof value === 'string' && value.indexOf('data:image/') === 0;
  const fitBudget = records => {
    const size = () => JSON.stringify(records).length;
    if (size() <= SYNC_BUDGET) return;
    const imgs = [];
    const scan = (value, path) => {
      if (isImage(value)) { imgs.push({ path, len: value.length }); return; }
      if (Array.isArray(value)) value.forEach((v, i) => scan(v, path.concat(i)));
      else if (value && typeof value === 'object') Object.keys(value).forEach(k => scan(value[k], path.concat(k)));
    };
    Object.entries(records).forEach(([idx, v]) => scan(v, [idx]));
    imgs.sort((a, b) => b.len - a.len);
    for (const it of imgs) {
      if (size() <= SYNC_BUDGET) break;
      let node = records;
      for (let i = 0; i < it.path.length - 1; i++) node = node[it.path[i]];
      if (node && typeof node === 'object') node[it.path[it.path.length - 1]] = '';
    }
  };
  // 最后一道防线：写入云端前，递归按「内容」给所有数组去重。
  // 即使将来有新的数组字段被重复合并，也不会把膨胀数据发出去触发 413。
  // 对象数组用 JSON.stringify 做键，基本类型直接用值，纯去重不丢任何唯一内容。
  const dedupeDeep = value => {
    if (Array.isArray(value)) {
      const seen = new Set();
      return value.map(v => dedupeDeep(v)).filter(item => {
        const key = (item && typeof item === 'object') ? JSON.stringify(item) : item;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (value && typeof value === 'object') {
      const out = {};
      Object.keys(value).forEach(k => { out[k] = dedupeDeep(value[k]); });
      return out;
    }
    return value;
  };
  // 恢复本机图片：收集所有 data:image 字段（含压缩后的 60KB 图），不只超大字段
  const collectImages = (value, path, out) => {
    if (isImage(value)) { out.push([path, value]); return; }
    if (Array.isArray(value)) value.forEach((v, i) => collectImages(v, path.concat(i), out));
    else if (value && typeof value === 'object') Object.keys(value).forEach(k => collectImages(value[k], path.concat(k), out));
  };
  // 旧版同步键与页面不一致，导致自定义类型/设置从未真正同步。首次运行把旧记录搬过来，已有设置优先。
  try {
    const oldSettings = read(localStorage, 'studio-settings-v1', null);
    const currentSettings = read(localStorage, 'studio-ops-settings-v1', null);
    if (oldSettings && Object.keys(oldSettings).length && (!currentSettings || !Object.keys(currentSettings).length)) {
      localStorage.setItem('studio-ops-settings-v1', JSON.stringify(oldSettings));
    }
  } catch {}

  // 姓名更正：曹傲宇 → 曹敖瑜。名字既出现在字段值里，也作为 rest/daily/monthly 的数据 key。
  // 一次性把本机各 scope、同步基线、历史快照里的旧名字全部改掉，避免旧设备同步时把旧名字推回云端。
  const RENAME_FLAG = 'studio-name-rename-caoyuyu-v1';
  const renameText = value => typeof value === 'string' ? value.split('曹傲宇').join('曹敖瑜') : value;
  const renameDeep = value => {
    if (typeof value === 'string') return renameText(value);
    if (Array.isArray(value)) return value.map(renameDeep);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [key, item] of Object.entries(value)) out[renameText(key)] = renameDeep(item);
      return out;
    }
    return value;
  };
  try {
    if (!localStorage.getItem(RENAME_FLAG)) {
      for (const key of Object.values(scopes)) {
        const data = read(localStorage, key, null);
        if (data != null) localStorage.setItem(key, JSON.stringify(renameDeep(data)));
      }
      const base = read(localStorage, cacheKey, null);
      if (base != null) localStorage.setItem(cacheKey, JSON.stringify(renameDeep(base)));
      const snaps = read(localStorage, SNAPSHOT_KEY, null);
      if (snaps != null) localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(renameDeep(snaps)));
      localStorage.setItem(RENAME_FLAG, '1');
    }
  } catch {}

  const sameRecords = (left, right) => Object.keys(left).length === Object.keys(right).length
    && Object.entries(left).every(([index, value]) => equal(value, right[index]));

  // ===== 老任务归档 =====
  // 同步服务有约 393KB 硬上限，任务会持续增长。把「45天前且已交付」的任务从同步副本里排除，
  // 但完整保留在本机（工作安排按日期可翻到、导出备份仍包含），云端体积长期稳定、不再撑爆。
  // 归档只移出同步、绝不删除本机数据；未交付/进行中的任务永远不会被归档。
  const ARCHIVE_DAYS = 45;
  const ARCHIVED_KEY = 'studio-ops-archived-ids-v1'; // 已归档任务 id 列表，避免本机把它当"新增"反复写回
  const ARCHIVE_LOG_KEY = 'studio-ops-archive-log-v1'; // 归档清单（含日期/品类），供查看与导出
  const isArchivedTask = task => {
    if (!task || !task.id || task.status !== '已交付') return false;
    const date = String(task.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - ARCHIVE_DAYS);
    return date < cutoff.toISOString().slice(0, 10);
  };
  const readArchivedIds = () => {
    const list = read(localStorage, ARCHIVED_KEY, []);
    return new Set(Array.isArray(list) ? list : []);
  };
  // 扫描本机任务，把符合条件的新归档任务记入清单（不动主存储，数据一条不少）
  function markArchived() {
    try {
      const tasks = read(localStorage, scopes.tasks, []);
      if (!Array.isArray(tasks) || !tasks.length) return;
      const ids = readArchivedIds();
      const log = read(localStorage, ARCHIVE_LOG_KEY, []);
      const logArr = Array.isArray(log) ? log : [];
      const logged = new Set(logArr.map(x => x && x.id));
      let changed = false;
      for (const task of tasks) {
        if (!isArchivedTask(task) || ids.has(task.id)) continue;
        ids.add(task.id);
        if (!logged.has(task.id)) logArr.push({ id: task.id, date: task.date, product: task.product || task.title || '', at: Date.now() });
        changed = true;
      }
      if (changed) {
        localStorage.setItem(ARCHIVED_KEY, JSON.stringify([...ids]));
        localStorage.setItem(ARCHIVE_LOG_KEY, JSON.stringify(logArr));
      }
    } catch {}
  }

  // 本机历史快照：每次云端数据即将写回本机前，先把当前本机数据留一份底。
  // 这样即使云端被错误覆盖，也有可回滚的版本。只保留最近几份且内容与上一份不同才存。
  function saveSnapshot(records) {
    try {
      const list = read(localStorage, SNAPSHOT_KEY, []);
      const arr = Array.isArray(list) ? list : [];
      if (arr.length && sameRecords(arr[0].records, records)) return;
      arr.unshift({ at: Date.now(), records });
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(arr.slice(0, SNAPSHOT_MAX)));
    } catch {}
  }

  function capture() {
    const records = Object.create(null);
    const archived = readArchivedIds();
    for (const [scope, key] of Object.entries(scopes)) {
      const data = read(localStorage, key, (scope === 'tasks' || scope === 'requests') ? [] : {});
      if (scope === 'tasks' || scope === 'requests') {
        // 已归档老任务不进入同步副本（本机完整保留），云端体积因此长期受控
        for (const task of data) if (task?.id && !(scope === 'tasks' && archived.has(task.id))) records[JSON.stringify([scope, task.id])] = stripBigDeep(task);
      } else if (scope === 'rest' || scope === 'daily' || scope === 'monthly') {
        for (const [date, people] of Object.entries(data)) {
          for (const [name, value] of Object.entries(people ?? {})) {
            records[JSON.stringify([scope, date, name])] = stripBigDeep(value);
          }
        }
      } else if (scope === 'settings') {
        records[JSON.stringify([scope, 'all'])] = stripBigDeep(data);
      } else {
        for (const [period, value] of Object.entries(data)) {
          records[JSON.stringify([scope, period])] = stripBigDeep(value);
        }
      }
    }
    fitBudget(records);
    return records;
  }

  function apply(records) {
    const data = { tasks: [], requests: [], rest: Object.create(null), daily: Object.create(null),
      monthly: Object.create(null), management: Object.create(null), settings: Object.create(null) };
    for (const [index, value] of Object.entries(records)) {
      if (value === null) continue;
      const [scope, id, name] = JSON.parse(index);
      if (scope === 'tasks' || scope === 'requests') data[scope].push(value);
      else if (scope === 'settings') data.settings = value;
      else if (scope === 'rest' || scope === 'daily' || scope === 'monthly') {
        (data[scope][id] ??= Object.create(null))[name] = value;
      } else if (Object.hasOwn(scopes, scope)) data[scope][id] = value;
    }
    for (const [scope, key] of Object.entries(scopes)) {
      // 云端数据覆盖本机时，把本机的大图按原路径恢复回去，避免照片丢失。
      // 大图只存在于设置（首页主视觉/配图/相册），且设置为固定对象结构，按路径恢复不会错位。
      if (scope === 'settings') {
        const localSettings = read(localStorage, key, {});
        const bigPairs = [];
        collectImages(localSettings, [], bigPairs);
        const merged = bigPairs.length ? restoreBig(data.settings, bigPairs) : data.settings;
        localStorage.setItem(key, JSON.stringify(merged));
      } else if (scope === 'tasks') {
        // 归档老任务不在云端，但必须保留在本机——按日期能在工作安排里翻到、导出备份仍包含。
        // 云端写回时把本机已归档的任务并回来，一条不少；用 id 去重避免重复。
        const localTasks = read(localStorage, key, []);
        const archivedIds = readArchivedIds();
        const cloudIds = new Set(data.tasks.map(t => t && t.id));
        const keepArchived = Array.isArray(localTasks)
          ? localTasks.filter(t => t && archivedIds.has(t.id) && !cloudIds.has(t.id)) : [];
        localStorage.setItem(key, JSON.stringify([...data.tasks, ...keepArchived]));
      } else {
        localStorage.setItem(key, JSON.stringify(data[scope]));
      }
    }
  }

  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = '团队同步';
  control.title = '点击=立即同步 · Shift+点击=换访问码 · Alt+点击=恢复历史版本（数据万一被覆盖时用）';
  document.querySelector('header nav').after(control);
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.style.cssText = 'font-size:12px;padding:4px 8px';
  control.after(status);

  let syncing = false;
  let hasUnsavedChanges = false;
  const mainEl = document.querySelector('#main');
  if (mainEl) {
    mainEl.addEventListener('input', e => {
      const t = e.target;
      if (t && t.matches('input:not([type="search"]),textarea,[contenteditable]')) hasUnsavedChanges = true;
    }, true);
    mainEl.addEventListener('change', e => {
      const t = e.target;
      if (t && t.matches('select,input:not([type="search"]),textarea') && !/Filter|Month|Day|Date|^person$/.test(t.id || '')) {
        hasUnsavedChanges = true;
      }
    }, true);
    mainEl.addEventListener('submit', () => {
      hasUnsavedChanges = false;
      setTimeout(sync, 350);
    }, true);
  }
  window.addEventListener('hashchange', () => { hasUnsavedChanges = false; });
  // 内置团队访问码：无需手动输码，打开即自动同步（localStorage/sessionStorage 已存的值优先）
  const BUILTIN_CODE = '2309c2e405e86590625b870c378fb4a1';
  let code = localStorage.getItem(codeKey) || sessionStorage.getItem(codeKey) || BUILTIN_CODE;
  if (code) localStorage.setItem(codeKey, code);
  const request = async (method, body) => {
    const send = useCode => fetch(endpoint, {
      method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + useCode, 'Content-Type': 'application/json' }
    });
    let response = await send(code);
    // 本机存过错误访问码（以前手动输错过被记住）会自动回退到内置正确码并纠正本地存储，
    // 之后所有人都不会再因为本机旧码一直卡在「访问码无效」。
    if (response.status === 401 && code !== BUILTIN_CODE) {
      code = BUILTIN_CODE;
      try { localStorage.setItem(codeKey, code); sessionStorage.setItem(codeKey, code); } catch {}
      response = await send(code);
    }
    if (response.status === 401) throw new Error('团队访问码无效');
    // 409(版本冲突) 和 5xx(云端临时故障) 都交给外层重试，不再一次失败就放弃
    if (response.status === 409 || response.status >= 500) return null;
    if (!response.ok) throw new Error('云端暂不可用 ' + response.status);
    return response.json();
  };

  async function sync() {
    if (!code || syncing || document.hidden) return;
    markArchived(); // 每轮同步先扫描并登记符合归档条件的老任务（只登记，不删本机数据）
    syncing = true;
    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        // 多人同时保存时略微错开重试，避免一直撞在同一个版本上
        if (attempt) await new Promise(resolve => setTimeout(resolve, 200 * attempt));
        const cloud = await request('GET');
        if (!cloud) continue; // GET 遇到 5xx，稍后重试
        const local = capture();
        const baseline = read(localStorage, cacheKey, null);
        const merged = Object.assign(Object.create(null), cloud.records);
        // 按字段合并任务：多人同时填同一条任务时，整条覆盖会把别人填的字段抹掉
        // （你填了当日条数、他填了状态，后同步的人用旧版本覆盖整条 → 字段丢失）。
        // 改为逐个字段比较：只有本机相对基线改过的字段才覆盖云端，别人填的字段保留。
        // 递归字段级合并：只在"本机相对基线改过"的节点写入，其余一律保留云端值。
        // 必须递归到嵌套层——memberReports 是按人名分组的对象，若只合并到 task 顶层，
        // 别人填自己那份时会用本机整块 memberReports 覆盖云端，把其他人(如杨建勋)
        // 已填的交付说明抹成空。递归后按 人名→字段 逐层比对，各人填报互不覆盖。
        const mergeChanged = (cloudVal, localVal, baseVal) => {
          if (cloudVal && localVal && typeof cloudVal === 'object' && typeof localVal === 'object'
            && !Array.isArray(cloudVal) && !Array.isArray(localVal)) {
            const base = baseVal && typeof baseVal === 'object' && !Array.isArray(baseVal) ? baseVal : {};
            const out = { ...cloudVal };
            for (const field of Object.keys(localVal)) {
              if (equal(localVal[field], base[field])) continue;
              out[field] = mergeChanged(cloudVal[field], localVal[field], base[field]);
            }
            return out;
          }
          return localVal;
        };
        // 判定一份成员填报是否有实质内容（空模板不算）
        const hasFill = r => !!r && typeof r === 'object' && (
          (Array.isArray(r.deliverables) && r.deliverables.length > 0) ||
          (r.counts && Object.keys(r.counts).length > 0) ||
          !!String(r.note || '').trim() || !!String(r.reason || '').trim() ||
          r.completion === 'complete' || r.completion === 'incomplete'
        );
        // 恢复保护：云端某人填报被抹成空模板、而本机还留着实填内容时，用本机补回。
        // 这样任何一台设备本机还保留着填报（例如杨建勋自己），一同步就能恢复，
        // 不会因为 baseline 恰好也是空而被合并循环跳过。只补空、绝不覆盖云端已有内容。
        const restoreMemberReports = (cloudVal, localVal) => {
          const cRep = cloudVal && cloudVal.memberReports;
          const lRep = localVal && localVal.memberReports;
          if (!cRep || typeof cRep !== 'object' || !lRep || typeof lRep !== 'object') return cloudVal;
          let patched = null;
          for (const name of Object.keys(lRep)) {
            if (hasFill(lRep[name]) && !hasFill(cRep[name])) {
              if (!patched) patched = { ...cRep };
              patched[name] = lRep[name];
            }
          }
          return patched ? { ...cloudVal, memberReports: patched } : cloudVal;
        };
        // 先对每条云端 task 做一次填报恢复（用本机仍在的内容补空），再走常规变更合并。
        for (const index of Object.keys(merged)) {
          let scope = '';
          try { scope = JSON.parse(index)[0]; } catch {}
          if (scope === 'tasks' && local[index]) {
            merged[index] = restoreMemberReports(merged[index], local[index]);
          }
        }
        for (const [index, value] of Object.entries(local)) {
          let scope = '';
          try { scope = JSON.parse(index)[0]; } catch {}
          if (baseline ? !equal(value, baseline[index]) : !Object.hasOwn(merged, index)) {
            // tasks 与 settings 都按字段合并：
            // - tasks：多人分别填同一条任务的不同字段时互不覆盖。
            // - settings：任何人新增的品类/拍摄类型/选项/花名册，都必须累加给所有人，
            //   不能被另一个人用还停留旧版的整体设置盖掉（这正是"我加了胭脂虫口红别人看不到"
            //   和"离职的人又冒出来"的根因）。只把本机相对基线改过的字段写回，其余保留云端。
            if (baseline && scope === 'tasks') {
              merged[index] = mergeChanged(merged[index], value, baseline[index]);
            } else if (scope === 'settings' && value && typeof value === 'object' && !Array.isArray(value)
                       && merged[index] && typeof merged[index] === 'object') {
              const base = baseline && baseline[index] && typeof baseline[index] === 'object' ? baseline[index] : {};
              const cloud = merged[index];
              // 管理后台刚做过全量重设（标记比云端新）→ 以本机为准；否则逐字段并集
              const fullSave = Number(value.settingsFullSaveAt || 0) > Number(cloud.settingsFullSaveAt || 0);
              if (fullSave) {
                // 管理后台刚做过全量重设（可删品类/移除离职）：以本机这份为准
                merged[index] = value;
              } else {
                const out = { ...cloud };
                for (const field of Object.keys(value)) {
                  if (equal(value[field], base[field])) continue; // 本机没改这个字段 → 保留云端
                  // 列表类字段（品类/类型/选项/相册）用并集合并，保证谁加的都在、又不覆盖别人。
                  // 必须按「内容」去重：gallery 是对象数组 [{src,caption}]，Set 对对象按引用去重无效，
                  // 每次同步都会把两边数组拼接导致指数膨胀（曾把 45 条相册滚成 3276 条、撑爆 413）。
                  if (Array.isArray(value[field]) && Array.isArray(cloud[field])) {
                    const seen = new Set();
                    out[field] = [...cloud[field], ...value[field]].filter(item => {
                      const key = typeof item === 'object' && item !== null ? JSON.stringify(item) : item;
                      if (seen.has(key)) return false;
                      seen.add(key);
                      return true;
                    });
                  } else if (field === 'roster' && value[field] && typeof value[field] === 'object'
                             && cloud.roster && typeof cloud.roster === 'object') {
                    // 花名册分组：只在云端缺这个岗位时才补，已有的岗位不动（避免把离职的人加回来）
                    const o = { ...cloud.roster };
                    for (const g of Object.keys(value.roster)) if (!Object.hasOwn(o, g)) o[g] = value.roster[g];
                    out.roster = o;
                  } else {
                    out[field] = value[field];
                  }
                }
                // 保留最新的全量保存标记，避免标记丢失后反复并集
                out.settingsFullSaveAt = Math.max(Number(cloud.settingsFullSaveAt || 0), Number(base.settingsFullSaveAt || 0));
                merged[index] = out;
              }
            } else {
              merged[index] = value;
            }
          }
        }
        if (baseline) {
          for (const index of Object.keys(baseline)) if (!Object.hasOwn(local, index)) merged[index] = null;
        }
        // 编辑时也必须照常同步：以前这里会在编辑时直接 return，导致每个人填表时
        // （焦点一直停在输入框）同步就中断——本机改动传不上去、别人的数据拉不下来，
        // 于是每个人只能看到一部分人的数据。现在无论是否在编辑都完成整轮合并：
        // 本机已保存的改动照常上报，云端数据照常拉取写入本机存储。
        // 页面 DOM 的防打断由 index.html 的 studio-team-refresh 监听
        // （isEditingNow/teamRefreshPending）负责，不会打断正在输入的内容。
        let latest = cloud;
        if (!sameRecords(merged, cloud.records)) {
          // 写入前最后防线：递归按内容去重，杜绝任何数组膨胀；再做体积预算兜底，
          // 保证请求体永远不超服务端上限，从根本上消除「数据一大就 413 卡死」。
          const outbound = dedupeDeep(merged);
          fitBudget(outbound);
          latest = await request('PUT', { revision: cloud.revision, records: outbound });
          if (!latest) continue;
        }
        const current = capture();
        if (!sameRecords(current, local)) continue;
        const visible = Object.fromEntries(Object.entries(latest.records).filter(([, value]) => value !== null));
        if (!sameRecords(local, visible)) {
          // 写回本机前先留底：万一下一轮发现数据被错误覆盖，可从这里回滚。
          saveSnapshot(local);
          apply(visible);
          window.dispatchEvent(new Event('studio-team-refresh'));
        }
        localStorage.setItem(cacheKey, JSON.stringify(visible));
        control.textContent = '团队同步';
        status.textContent = '已同步';
        return;
      }
      throw new Error('云端繁忙，稍后重试');
    } catch (error) {
      const reason = error.name === 'TimeoutError' || /timeout|abort/i.test(error.message || '') ? '连接超时'
        : error.message === '团队访问码无效' ? '访问码无效'
        : /413/.test(error.message || '') ? '数据量临时过大，请刷新页面更新到最新版后自动重试'
        : /^云端暂不可用/.test(error.message || '') ? error.message
        : error.message === '云端繁忙，稍后重试' ? '云端繁忙'
        : '网络异常';
      status.textContent = '同步待重试（' + reason + '）· 本机记录已保留';
      status.title = error.message || String(error);
    } finally {
      syncing = false;
    }
  }

  // 一键恢复本机历史快照：万一一轮同步把数据冲掉，可回滚到之前的版本。
  // 恢复会写回本机，并以「当前云端」为基线重新同步，把这份数据补回云端；
  // 字段级合并保证只补回自己那份、不覆盖别人后填的内容。
  function restoreFromSnapshot() {
    const list = read(localStorage, SNAPSHOT_KEY, []);
    const arr = Array.isArray(list) ? list : [];
    if (!arr.length) { alert('本机还没有历史快照可恢复。'); return; }
    const menu = arr.map((s, i) => (i + 1) + '. ' + new Date(s.at).toLocaleString()).join('\n');
    const pick = prompt('选择要恢复的历史版本（输入序号）：\n\n' + menu + '\n\n恢复后会把它重新同步给所有人。', '1');
    if (pick == null) return;
    const chosen = arr[Number(pick) - 1];
    if (!chosen || !chosen.records) { alert('无效的序号。'); return; }
    if (!confirm('确定恢复 ' + new Date(chosen.at).toLocaleString() + ' 的数据吗？\n当前数据会被这份版本替换，并同步给团队所有人。')) return;
    apply(chosen.records);
    window.dispatchEvent(new Event('studio-team-refresh'));
    status.textContent = '恢复中…';
    // 直接用「只补空、不覆盖」的恢复逻辑把快照内容并入当前云端，再写回基线，
    // 绝不能走普通 sync 的 mergeChanged——那会把快照里的旧内容当成改动，
    // 反而覆盖掉别人在恢复期间新填的内容（二次破坏）。
    request('GET').then(cloud => {
      if (!cloud) { sync(); return; }
      const merged = Object.assign(Object.create(null), cloud.records);
      for (const [index, value] of Object.entries(chosen.records)) {
        let scope = '';
        try { scope = JSON.parse(index)[0]; } catch {}
        if (scope === 'tasks' && merged[index] && value) {
          merged[index] = restoreMemberReports(merged[index], value);
        } else if (!Object.hasOwn(merged, index)) {
          merged[index] = value;
        }
      }
      request('PUT', { revision: cloud.revision, records: merged }).then(latest => {
        const visible = Object.fromEntries(Object.entries((latest || cloud).records).filter(([, v]) => v !== null));
        apply(visible);
        localStorage.setItem(cacheKey, JSON.stringify(visible));
        window.dispatchEvent(new Event('studio-team-refresh'));
        status.textContent = '已恢复';
        sync();
      }).catch(() => sync());
    }).catch(() => sync());
  }

  // 点按钮直接同步；Shift+点击换码；Alt+点击恢复历史版本（均不影响日常操作）
  control.onclick = event => {
    if (syncing) return;
    if (event.altKey) { restoreFromSnapshot(); return; }
    if (event.shiftKey) {
      const next = prompt('输入团队同步访问码', code || '');
      if (!next?.trim()) return;
      code = next.trim();
      localStorage.setItem(codeKey, code);
    }
    status.textContent = '连接中…';
    sync();
  };
  window.addEventListener('focus', sync);
  document.addEventListener('visibilitychange', sync);
  setInterval(sync, 10000);
  sync();
})();
