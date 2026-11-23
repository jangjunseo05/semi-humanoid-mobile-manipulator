/* semiH_web 체험용 데모
   실제 앱(semiH_web/pages/main.py)의 화면 구성과 상태 규칙을 브라우저 안에서 흉내 낸다.
   실제 프로세스는 띄우지 않는다 — PID와 경과 시간은 가상 값이다. */
(function () {
  "use strict";

  // ---------- 실제 앱과 같은 정의 ----------
  var MODE_RANK = { sim: 1, slam: 2, nav: 3, explore: 4 };
  var MODES = [
    ["sim", "🟢 sim"], ["slam", "🗺️ slam"], ["nav", "🧭 nav"], ["explore", "🚀 explore"]
  ];
  var MODE_DESC = {
    sim: "Gazebo에 로봇만 스폰합니다. 지도 작성(SLAM)도, 자율주행(Nav2)도 켜지지 않습니다 — 로봇 모델/센서가 정상인지 확인하거나 팔 조작만 테스트하고 싶을 때 적합합니다.",
    slam: "sim + <b>SLAM</b>(slam_toolbox 지도 작성). 라이다로 주변을 스캔해 실시간으로 지도를 만듭니다. 아직 자율주행 기능은 없어서, 지도를 채우려면 로봇을 직접 움직여야 합니다(예: teleop, <code>/cmd_vel</code> 발행).",
    nav: "sim + SLAM + <b>Nav2</b>(자율주행). 목표 지점을 주면 장애물을 피해 경로를 계산해 이동합니다 — <b>다만 목표는 로봇이 스스로 정하지 않습니다.</b> 사람이 RViz에서 지도를 클릭해 목표를 줘야 움직입니다. 인식 · 수집 카드도 이 mode부터 활성화됩니다.",
    explore: "nav가 하는 것 전부 + <b>목표를 사람이 안 줘도 로봇이 스스로</b> 미탐색 영역을 찾아다니며 지도를 완성합니다(자율 탐색). 더 이상 갈 곳이 없으면 스스로 멈춥니다."
  };
  var NODES = [
    { key: "yolo_detection", icon: "🔍", title: "YOLO 인식", exe: "yolo_detection_node", pkg: "semih_perception",
      desc: "카메라 영상에서 물체를 실시간으로 탐지합니다(YOLOv8). 탐지 결과를 그려 넣은 영상을 <code>/yolo/image_annotated</code> 토픽으로 발행합니다 — '인식 결과 창도 함께 열기'가 켜져 있으면 그 토픽을 보여주는 rqt_image_view 창이 같이 뜹니다. 아래 '3D 좌표 추출'과 '팔 뻗기'가 동작하려면 <b>이게 먼저 켜져 있어야</b> 합니다." },
    { key: "target_3d", icon: "📐", title: "3D 좌표 추출", exe: "target_3d_node", pkg: "semih_perception",
      desc: "YOLO가 찾은 물체의 화면상 위치를 뎁스(깊이) 카메라 정보와 결합해 실제 3D 공간 좌표(x, y, z)로 변환합니다. <code>/target_point</code> 토픽으로 발행하며, '팔 뻗기'가 이 좌표를 받아서 씁니다." },
    { key: "arm_reach", icon: "🦾", title: "팔 뻗기 (인식한 물체로 이동)", exe: "arm_reach_node", pkg: "semih_perception",
      desc: "'3D 좌표 추출'이 계산한 목표 좌표(<code>/target_point</code>)를 받아 로봇 팔의 역기구학(IK)을 계산하고, 팔을 그 위치까지 움직입니다 — 즉 <b>카메라로 인식한 물체 쪽으로 팔을 뻗는</b> 기능입니다." },
    { key: "hdf5_collector", icon: "💾", title: "HDF5 데이터 수집", exe: "hdf5_collector_node", pkg: "semih_data_collection",
      desc: "카메라 · 깊이 · 관절 상태 등을 동기화해서 <code>duration_sec</code> 동안 <code>.h5</code> 파일로 저장합니다(학습용 데이터 수집). ⚠️ 저장이 끝나도 프로세스가 자동으로 꺼지지 않으니, 완료 후에는 직접 정지 버튼을 눌러야 합니다." }
  ];

  // ---------- 가상 상태 (실제 앱에서는 topic_watcher.get_system_status()) ----------
  var S = {
    bringup: { running: false, mode: null, pid: null, headless: true },
    rviz: { running: false, pid: null },
    imageView: { running: false, pid: null },
    nodes: { yolo_detection: [], target_3d: [], arm_reach: [], hdf5_collector: [] },
    showGui: false, yoloAutoView: true, hdf5Duration: 10,
    flash: {}  // 카드별 1회성 안내 (st.success / st.error)
  };
  var nextPid = 41000 + Math.floor(Math.random() * 3000);
  function pid() { nextPid += 7 + Math.floor(Math.random() * 40); return nextPid; }
  var seq = 0;

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function elapsed(t0) { var s = Math.floor((Date.now() - t0) / 1000); return Math.floor(s / 60) + "분 " + (s % 60) + "초"; }
  function rank(m) { return MODE_RANK[m] || 0; }
  function anyNode() { return NODES.some(function (n) { return S.nodes[n.key].length > 0; }); }
  function hdf5Saved() { var h = S.nodes.hdf5_collector[0]; return !!h && (Date.now() - h.started) / 1000 >= h.duration; }
  function flash(card, kind, msg) { S.flash[card] = { kind: kind, msg: msg }; }
  function takeFlash(card) { var f = S.flash[card]; delete S.flash[card]; return f ? '<div class="banner ' + (f.kind === "error" ? "err" : "ok") + '">' + f.msg + "</div>" : ""; }
  function pop(html) { return '<details class="pop"><summary>설명</summary><p>' + html + "</p></details>"; }
  function metric(label, value) { return '<div class="metric"><div class="label">' + label + '</div><div class="value">' + esc(value) + "</div></div>"; }

  // 실제 앱 get_next_action()과 같은 우선순위 (첫 매치 채택)
  function nextAction() {
    if (S.nodes.hdf5_collector.length && hdf5Saved())
      return ["warning", "⚠️", "HDF5 저장이 완료됐지만 프로세스가 아직 실행 중입니다 — 아래 '인식 · 수집' 카드에서 정지 버튼을 눌러 종료하세요."];
    if (!S.bringup.running)
      return ["action", "🚀", "환경이 꺼져 있습니다 — 아래 '환경' 카드에서 mode를 먼저 선택해 시작하세요."];
    if (rank(S.bringup.mode) < rank("nav"))
      return ["action", "➡️", "현재 mode=" + S.bringup.mode + "로 실행 중입니다 — 인식/수집 노드를 쓰려면 '환경' 카드에서 nav 이상으로 전환하세요."];
    if (!anyNode())
      return ["action", "➡️", "환경이 준비됐습니다 — 아래 '인식 · 수집' 카드에서 노드를 시작할 수 있습니다."];
    return ["success", "✅", "정상 동작 중입니다."];
  }

  function head(el, role, text) { el.className = "card-head " + role; el.textContent = text; }

  // ---------- 그리기 ----------
  function renderCta() {
    var a = nextAction();
    head(document.getElementById("cta"), a[0], a[1] + " " + a[2]);
  }

  function renderEnv() {
    var b = S.bringup, body = document.getElementById("env-body");
    head(document.getElementById("env-head"), b.running ? "warning" : "action", "🖥️ 환경 (Gazebo / SLAM / Nav2 / explore)");
    var h = takeFlash("env");
    if (b.running) {
      h += '<p class="caption">⚠️ 현재 mode=\'' + b.mode + "'로 이미 실행 중입니다 — 다른 mode로 바꾸려면 먼저 종료하세요.</p>";
      h += '<div class="metrics three">' + metric("mode", b.mode) + metric("PID (가상)", b.pid) + metric("headless", b.headless ? "True" : "False") + "</div>";
      h += '<button class="btn primary" data-act="stop-bringup">⏹ 환경 종료</button>';
    } else {
      h += '<p class="caption">각 mode는 누적입니다: sim ⊂ slam ⊂ nav ⊂ explore (예: nav = sim + SLAM + Nav2).</p>';
      h += '<label class="check"><input type="checkbox" data-act="gui"' + (S.showGui ? " checked" : "") + "> Gazebo GUI 창도 띄우기 (headless 끄기)</label>";
      if (S.showGui) h += '<p class="caption">⚠️ Gazebo 창이 화면에 안 뜨고 아이콘만 남으면 이 체크를 끄고 RViz로 보세요 (GPU 가속이 없는 WSLg 환경 대비).</p>';
      h += '<div class="mode-grid">';
      MODES.forEach(function (m) {
        h += '<div class="mode-col"><button class="btn" data-act="start-bringup" data-mode="' + m[0] + '">' + m[1] + "</button>" + pop(MODE_DESC[m[0]]) + "</div>";
      });
      h += "</div>";
    }
    body.innerHTML = h;
  }

  function renderRviz() {
    var r = S.rviz, b = S.bringup, body = document.getElementById("rviz-body");
    head(document.getElementById("rviz-head"), r.running ? "success" : "action", "🖼️ RViz — 지도 보기 / 목표 주기");
    var h = takeFlash("rviz");
    if (!b.running) h += '<p class="caption">환경이 꺼져 있습니다 — 지금 열어도 빈 화면입니다. 먼저 \'환경\' 카드에서 mode를 시작하세요.</p>';
    else if (rank(b.mode) < rank("nav")) h += '<p class="caption">현재 mode=\'' + b.mode + "' — 목표를 주는 기능은 nav 이상에서만 의미가 있습니다.</p>";
    if (r.running) h += '<div class="metrics three">' + metric("PID (가상)", r.pid) + '</div><button class="btn" data-act="stop-rviz">⏹ RViz 닫기</button>';
    else h += '<button class="btn" data-act="start-rviz">🖼️ RViz 열기</button>';
    body.innerHTML = h;
  }

  function nodeCard(n, blocked, reason) {
    var list = S.nodes[n.key], isHdf5 = n.key === "hdf5_collector", isYolo = n.key === "yolo_detection";
    var locked = isHdf5 && list.length > 0;
    var h = '<div class="card"><div class="card-head ' + (blocked ? "warning" : "action") + '">' + n.icon + " " + n.title + "</div>" + pop(n.desc);
    h += takeFlash(n.key);
    if (blocked) h += '<p class="caption">⚠️ ' + reason + "</p>";
    if (isHdf5) {
      if (locked && !blocked) h += '<p class="caption">⚠️ 이미 실행 중입니다 — 중복 실행은 저장 파일 충돌로 크래시하므로 새로 시작하는 버튼은 막혀 있습니다.</p>';
      h += '<p class="caption"><code>ros2 run ' + n.pkg + " " + n.exe + "</code> — 동시에 1개만 실행 가능(하드 락).</p>";
      h += '<label class="field">duration_sec<input type="number" min="1" step="5" value="' + S.hdf5Duration + '" data-act="duration"' + (blocked || locked ? " disabled" : "") + "></label>";
      h += '<button class="btn" data-act="start-node" data-node="' + n.key + '"' + (blocked || locked ? " disabled" : "") + ">▶ HDF5 수집 시작</button>";
      if (locked) {
        var inst = list[0];
        h += '<div class="metrics three">' + metric("PID (가상)", inst.pid) + '<div class="metric"><div class="label">경과 시간</div><div class="value" data-elapsed="' + inst.started + '">' + elapsed(inst.started) + "</div></div></div>";
        if (hdf5Saved()) h += '<div class="banner warn">저장 완료 로그가 확인됐습니다 — 정지 버튼을 눌러 종료하세요.</div>';
        h += '<button class="btn primary" data-act="stop-node" data-node="' + n.key + '" data-id="' + inst.id + '">⏹ HDF5 수집 정지</button>';
      }
    } else {
      h += '<p class="caption"><code>ros2 run ' + n.pkg + " " + n.exe + "</code> — 여러 개 동시 실행 가능, 인스턴스별로 개별 종료합니다.</p>";
      if (n.key === "arm_reach" && list.length > 0 && !blocked)
        h += '<p class="caption">⚠️ 이미 ' + list.length + "개가 실행 중입니다 — arm_reach를 여러 개 동시에 켜면 팔이 서로 다른 목표를 두고 경합할 수 있습니다.</p>";
      h += '<p class="caption">현재 ' + list.length + "개 실행 중</p>";
      if (isYolo) h += '<label class="check"><input type="checkbox" data-act="yolo-view"' + (S.yoloAutoView ? " checked" : "") + (blocked ? " disabled" : "") + "> 인식 결과 창(rqt_image_view)도 함께 열기</label>";
      h += '<button class="btn" data-act="start-node" data-node="' + n.key + '"' + (blocked ? " disabled" : "") + ">▶ " + n.title + " 새로 시작</button>";
      list.forEach(function (inst) {
        h += '<div class="inst"><span>PID ' + inst.pid + ' (가상)</span><span data-elapsed="' + inst.started + '">' + elapsed(inst.started) + ' 경과</span><button class="btn small" data-act="stop-node" data-node="' + n.key + '" data-id="' + inst.id + '">⏹ 종료</button></div>';
      });
      if (isYolo) {
        if (S.imageView.running) h += '<div class="inst"><span>🖼 인식 결과 창 실행 중 · PID ' + S.imageView.pid + " (가상) · <code>/yolo/image_annotated</code></span><span></span><button class=\"btn small\" data-act=\"stop-view\">⏹ 창 닫기</button></div>";
        else h += '<button class="btn" data-act="start-view">🖼 인식 결과 창 열기</button>';
      }
    }
    return h + "</div>";
  }

  function renderNodes() {
    var b = S.bringup, blocked = !b.running || rank(b.mode) < rank("nav"), reason = "";
    if (!b.running) reason = "환경이 꺼져 있습니다 — 먼저 '환경' 카드에서 nav 이상으로 시작하세요.";
    else if (blocked) reason = "현재 mode='" + b.mode + "' — nav 이상이어야 인식/수집 노드를 쓸 수 있습니다.";
    document.getElementById("nodes").innerHTML = NODES.map(function (n) { return nodeCard(n, blocked, reason); }).join("");
  }

  function renderLogs() {
    var paths = [];
    if (S.bringup.running) paths.push("logs/jobs/bringup.log");
    if (S.rviz.running) paths.push("logs/jobs/rviz.log");
    if (S.imageView.running) paths.push("logs/jobs/image_view.log");
    NODES.forEach(function (n) { S.nodes[n.key].forEach(function (i) { paths.push("logs/jobs/" + i.stage + ".log"); }); });
    document.getElementById("logs").innerHTML = paths.length
      ? paths.map(function (p) { return "<pre>" + p + "</pre>"; }).join("")
      : '<p class="empty">실행 중인 job이 없습니다.</p>';
  }

  function render() { renderCta(); renderEnv(); renderRviz(); renderNodes(); renderLogs(); }

  // ---------- 조작 (실제 앱에서는 launch_runner / node_runner 호출) ----------
  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-act]");
    if (!t || t.disabled || t.tagName === "INPUT") return;
    var act = t.getAttribute("data-act"), node = t.getAttribute("data-node");
    if (act === "start-bringup") {
      var m = t.getAttribute("data-mode");
      S.bringup = { running: true, mode: m, pid: pid(), headless: !S.showGui };
      flash("env", "ok", "mode=" + m + "로 시작했습니다" + (S.showGui ? " (Gazebo 창 포함)." : " (headless — RViz로 시각화)."));
    } else if (act === "stop-bringup") {
      S.bringup = { running: false, mode: null, pid: null, headless: true };
      flash("env", "ok", "환경을 종료했습니다.");
    } else if (act === "start-rviz") {
      S.rviz = { running: true, pid: pid() };
      flash("rviz", "ok", "RViz를 시작했습니다 (실제 앱에서는 별도 창으로 뜹니다).");
    } else if (act === "stop-rviz") {
      S.rviz = { running: false, pid: null };
    } else if (act === "start-view") {
      S.imageView = { running: true, pid: pid() };
      flash("yolo_detection", "ok", "인식 결과 창을 열었습니다 (실제 앱에서는 별도 rqt_image_view 창).");
    } else if (act === "stop-view") {
      S.imageView = { running: false, pid: null };
    } else if (act === "start-node") {
      var n = NODES.filter(function (x) { return x.key === node; })[0];
      if (node === "hdf5_collector" && S.nodes[node].length) {
        // 실제 앱의 하드 락: 잠금 파일이 이미 있으면 JobConflictError
        flash(node, "error", "JobConflictError: hdf5_collector가 이미 실행 중입니다.");
      } else {
        seq += 1;
        var stage = node === "hdf5_collector" ? node : node + "_" + seq;
        S.nodes[node].push({ id: seq, pid: pid(), started: Date.now(), stage: stage, duration: S.hdf5Duration });
        if (node === "yolo_detection" && S.yoloAutoView && !S.imageView.running) S.imageView = { running: true, pid: pid() };
        flash(node, "ok", node === "hdf5_collector" ? "HDF5 수집을 시작했습니다. (데모: " + S.hdf5Duration + "초 뒤 저장 완료)" : n.title + " 인스턴스를 시작했습니다.");
      }
    } else if (act === "stop-node") {
      var id = +t.getAttribute("data-id");
      S.nodes[node] = S.nodes[node].filter(function (i) { return i.id !== id; });
      if (node === "hdf5_collector") flash(node, "ok", "정지했습니다.");
    } else return;
    render();
  });
  document.addEventListener("change", function (e) {
    var t = e.target, act = t.getAttribute && t.getAttribute("data-act");
    if (act === "gui") { S.showGui = t.checked; renderEnv(); }
    else if (act === "yolo-view") { S.yoloAutoView = t.checked; }
    else if (act === "duration") { var v = parseFloat(t.value); S.hdf5Duration = v >= 1 ? v : 1; }
  });

  // 실제 앱의 3초 자동 새로고침 대신: 경과 시간과 HDF5 저장 완료를 1초마다 갱신
  var wasSaved = false;
  setInterval(function () {
    [].forEach.call(document.querySelectorAll("[data-elapsed]"), function (el) {
      var txt = elapsed(+el.getAttribute("data-elapsed"));
      el.textContent = el.classList.contains("value") ? txt : txt + " 경과";
    });
    var saved = S.nodes.hdf5_collector.length > 0 && hdf5Saved();
    if (saved !== wasSaved) { wasSaved = saved; renderCta(); renderNodes(); }
  }, 1000);

  // ---------- 사이드바 페이지 전환 ----------
  function route() {
    var key = (location.hash || "#control").slice(1);
    if (!document.getElementById("page-" + key)) key = "control";
    [].forEach.call(document.querySelectorAll(".page"), function (p) { p.hidden = p.id !== "page-" + key; });
    [].forEach.call(document.querySelectorAll("#nav a"), function (a) { a.classList.toggle("active", a.getAttribute("data-page") === key); });
  }
  window.addEventListener("hashchange", function () { route(); window.scrollTo(0, 0); });
  route();
  render();
})();
