(() => {
  "use strict";

  const DAYS_ORDER = [
    "Lunes",
    "Martes",
    "Miércoles",
    "Jueves",
    "Viernes",
    "Sábado",
    "Domingo",
  ];

  const STATUS_FLOW = {
    pendiente: "en_progreso",
    en_progreso: "entregada",
    entregada: "pendiente",
  };

  const STATUS_LABELS = {
    pendiente: "Pendiente",
    en_progreso: "En progreso",
    entregada: "Entregada",
  };

  const EX_CATEGORY_LABELS = {
    calculo: "Cálculo",
    geometria: "Geometría",
    fisica: "Física",
  };

  const state = {
    careers: [],
    courses: [],
    tasks: [],
    grades: [],
    study_blocks: [],
    exercises: [],
    careerFilter: "all",
    statusFilter: "all",
    activeCourseId: null,
    exCourseFilter: "all",
    exFilterGuide: "all",
    exCategoryFilter: "all",
    activeExerciseId: null,
    activeStepIndex: 0,
    exPlaying: false,
    exTimerId: null,
    exAlgTimers: [],
    exAlgRafId: null,
    lastDataMtime: null,
    knownExerciseIds: new Set(),
    modalCourseFiles: [],
    modalReaderPath: null,
    graphNodes: [],
    graphEdges: [],
    graphLayout: {},
    graphCareerFilter: "all",
    graphSearch: "",
    selectedGraphNodeId: null,
    graphLoaded: false,
    isStaticMode: false,
  };

  // ---------- Helpers ----------
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message, isError = false) {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = `toast${isError ? " is-error" : ""}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function encodeRelPath(relPath) {
    return String(relPath || "")
      .replace(/\\/g, "/")
      .split("/")
      .filter((part) => part.length > 0)
      .map(encodeURIComponent)
      .join("/");
  }

  function getVaultAssetUrl(relPath) {
    return state.isStaticMode
      ? `./vault/${encodeRelPath(relPath)}`
      : `/api/file-content?path=${encodeURIComponent(relPath)}`;
  }

  function getMarkdownApiUrl(relPath) {
    return state.isStaticMode
      ? `./static-api/files/${encodeRelPath(relPath)}.json`
      : `/api/file-content?path=${encodeURIComponent(relPath)}`;
  }

  function enableStaticMode() {
    state.isStaticMode = true;
    const pill = document.getElementById("live-sync-pill");
    if (pill) {
      pill.textContent = "● Modo consulta (En línea)";
    }
  }

  async function api(url, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    if (state.isStaticMode && method !== "GET") {
      throw new Error(
        "Modo consulta en línea: edita desde tu computadora y haz git push"
      );
    }

    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const text = await res.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (_err) {
        if (!res.ok) {
          throw new Error(`Error HTTP ${res.status}`);
        }
        throw new Error("Respuesta no JSON del servidor");
      }
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `Error HTTP ${res.status}`);
    }
    return data;
  }

  function getCourseMap() {
    const map = {};
    for (const c of state.courses) {
      map[c.id] = c;
    }
    return map;
  }

  function getCareerMap() {
    const map = {};
    for (const c of state.careers) {
      map[c.id] = c;
    }
    return map;
  }

  function getNextMondayDate() {
    const now = new Date();
    const day = now.getDay(); // 0=Sun, 1=Mon
    const daysUntilMonday = (1 - day + 7) % 7;
    const nextMon = new Date(now);
    nextMon.setHours(23, 59, 0, 0);
    nextMon.setDate(now.getDate() + daysUntilMonday);
    return nextMon;
  }

  function formatDateShort(dateStr) {
    if (!dateStr) return "Sin fecha";
    const parts = dateStr.split("-");
    if (parts.length !== 3) return dateStr;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString("es-GT", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  }

  function toISODate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  // ---------- Data Loading ----------
  async function loadData() {
    try {
      let data;
      if (!state.isStaticMode) {
        try {
          data = await api("/api/data");
          if (!data || !Array.isArray(data.courses)) {
            throw new Error("Respuesta inválida de /api/data");
          }
        } catch (_err) {
          enableStaticMode();
          data = await api("./static-api/data.json");
        }
      } else {
        data = await api("./static-api/data.json");
      }
      state.careers = data.careers || [];
      state.courses = data.courses || [];
      state.tasks = data.tasks || [];
      state.grades = data.grades || [];
      state.study_blocks = data.study_blocks || [];
      state.exercises = data.exercises || [];
      if (state.activeExerciseId && !state.exercises.some((e) => e.id === state.activeExerciseId)) {
        state.activeExerciseId = null;
        state.activeStepIndex = 0;
      }
      if (!state.activeExerciseId && state.exercises.length > 0) {
        state.activeExerciseId = state.exercises[0].id;
        state.activeStepIndex = 0;
      }
      populateCourseSelects();
      renderAll();
    } catch (err) {
      showToast(`No se pudieron cargar los datos: ${err.message}`, true);
    }
  }

  let liveSyncInFlight = false;

  async function initLiveSync() {
    if (state.isStaticMode) return;
    state.knownExerciseIds = new Set(
      state.exercises.map((e) => e?.id).filter(Boolean)
    );
    try {
      const v = await api("/api/version");
      state.lastDataMtime = v.mtime ?? null;
    } catch (_err) {
      // Poll loop will initialize lastDataMtime on next successful check
    }
    setInterval(pollDataVersion, 2500);
  }

  async function pollDataVersion() {
    if (state.isStaticMode || document.visibilityState !== "visible" || liveSyncInFlight) return;
    liveSyncInFlight = true;
    try {
      const v = await api("/api/version");
      if (state.lastDataMtime === null) {
        state.lastDataMtime = v.mtime ?? null;
        state.knownExerciseIds = new Set(
          state.exercises.map((e) => e?.id).filter(Boolean)
        );
        return;
      }
      if (v.mtime !== state.lastDataMtime) {
        state.lastDataMtime = v.mtime;
        const hasNewExercise =
          Boolean(v.latest_exercise_id) &&
          !state.knownExerciseIds.has(v.latest_exercise_id);

        await loadData();
        state.knownExerciseIds = new Set(
          state.exercises.map((e) => e?.id).filter(Boolean)
        );

        if (hasNewExercise) {
          const latestEx = state.exercises.find(
            (e) => e.id === v.latest_exercise_id
          );
          if (latestEx) {
            if (
              state.exCourseFilter !== "all" &&
              latestEx.cursoId !== state.exCourseFilter
            ) {
              state.exCourseFilter = "all";
              const exCourseSel = document.getElementById("ex-filter-course");
              if (exCourseSel) exCourseSel.value = "all";
            }
            if (
              state.exFilterGuide !== "all" &&
              (latestEx.guia || "").trim() !== state.exFilterGuide
            ) {
              state.exFilterGuide = "all";
              const exGuideSel = document.getElementById("ex-filter-guide");
              if (exGuideSel) exGuideSel.value = "all";
            }
            if (
              state.exCategoryFilter !== "all" &&
              latestEx.categoria !== state.exCategoryFilter
            ) {
              state.exCategoryFilter = "all";
              document
                .querySelectorAll("#ex-filter-category .pill")
                .forEach((p) => {
                  p.classList.toggle("active", p.dataset.category === "all");
                });
            }
          }
          stopExercisePlayback();
          state.activeExerciseId = v.latest_exercise_id;
          state.activeStepIndex = 0;
          renderExercises();
          activateTab("exercises");
          showToast("Nueva resolución cargada desde el chat");
        }

        const graphTabActive = document
          .getElementById("tab-graph")
          ?.classList.contains("active");
        if (graphTabActive || state.graphLoaded) {
          loadGraph(true);
        }
      }
    } catch (_err) {
      // Ignore transient polling failures
    } finally {
      liveSyncInFlight = false;
    }
  }

  function populateCourseSelects() {
    const selects = [
      document.getElementById("task-course"),
      document.getElementById("grade-course"),
    ];

    for (const select of selects) {
      if (!select) continue;
      const previous = select.value;
      select.innerHTML = "";

      for (const career of state.careers) {
        const group = document.createElement("optgroup");
        group.label = career.short_name || career.name;
        const courses = state.courses.filter((c) => c.career_id === career.id);
        for (const course of courses) {
          const opt = document.createElement("option");
          opt.value = course.id;
          opt.textContent = course.name;
          group.appendChild(opt);
        }
        select.appendChild(group);
      }

      if (previous && state.courses.some((c) => c.id === previous)) {
        select.value = previous;
      }
    }

    const exFilterSelect = document.getElementById("ex-filter-course");
    if (exFilterSelect) {
      const prevEx = exFilterSelect.value || "all";
      exFilterSelect.innerHTML = `<option value="all">Todos los cursos</option>`;
      for (const career of state.careers) {
        const group = document.createElement("optgroup");
        group.label = career.short_name || career.name;
        const courses = state.courses.filter((c) => c.career_id === career.id);
        for (const course of courses) {
          const opt = document.createElement("option");
          opt.value = course.id;
          opt.textContent = course.name;
          group.appendChild(opt);
        }
        exFilterSelect.appendChild(group);
      }
      if (prevEx === "all" || state.courses.some((c) => c.id === prevEx)) {
        exFilterSelect.value = prevEx;
      }
    }

    populateExerciseGuideFilter();
    syncMathDueTimeHint();
  }

  function populateExerciseGuideFilter() {
    const guideSelect = document.getElementById("ex-filter-guide");
    if (!guideSelect) return;

    const prevGuide = state.exFilterGuide || guideSelect.value || "all";
    const guides = Array.from(
      new Set(
        state.exercises
          .map((ex) => (typeof ex.guia === "string" ? ex.guia.trim() : ""))
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b, "es", { numeric: true, sensitivity: "base" }));

    guideSelect.innerHTML = `<option value="all">Todas las guías</option>`;
    for (const guia of guides) {
      const opt = document.createElement("option");
      opt.value = guia;
      opt.textContent = guia;
      guideSelect.appendChild(opt);
    }

    if (prevGuide === "all" || guides.includes(prevGuide)) {
      state.exFilterGuide = prevGuide;
      guideSelect.value = prevGuide;
    } else {
      state.exFilterGuide = "all";
      guideSelect.value = "all";
    }
  }

  function syncMathDueTimeHint() {
    const courseSelect = document.getElementById("task-course");
    const timeInput = document.getElementById("task-due-time");
    const dateInput = document.getElementById("task-due-date");
    const hint = document.getElementById("math-time-hint");
    if (!courseSelect || !timeInput || !hint) return;

    const course = getCourseMap()[courseSelect.value];
    const isMath = course && course.career_id === "matematica";
    if (isMath) {
      timeInput.value = "23:59";
      hint.hidden = false;
      if (dateInput && !dateInput.value) {
        dateInput.value = toISODate(getNextMondayDate());
      }
    } else {
      hint.hidden = true;
      if (dateInput && !dateInput.value) {
        dateInput.value = toISODate(new Date());
      }
    }
  }

  // ---------- Rendering ----------
  function renderAll() {
    renderHeaderStats();
    renderTasks();
    renderSaturdaySchedule();
    renderStudyBlocks();
    renderCourses();
    renderGrades();
    renderExercises();
  }

  function renderHeaderStats() {
    const pendingTasks = state.tasks.filter((t) => t.status !== "entregada");
    const inProgressCount = state.tasks.filter((t) => t.status === "en_progreso").length;
    const doneCount = state.tasks.filter((t) => t.status === "entregada").length;

    document.getElementById("stat-pending").textContent = String(pendingTasks.length);
    document.getElementById("stat-pending-meta").textContent =
      `${inProgressCount} en progreso · ${doneCount} entregadas`;

    document.getElementById("stat-courses").textContent = String(state.courses.length);

    const nextMon = getNextMondayDate();
    const today = new Date();
    const diffDays = Math.round(
      (new Date(nextMon.getFullYear(), nextMon.getMonth(), nextMon.getDate()) -
        new Date(today.getFullYear(), today.getMonth(), today.getDate())) /
        86400000
    );

    const monText =
      diffDays === 0
        ? "Hoy · 23:59"
        : diffDays === 1
          ? "Mañana · 23:59"
          : `${nextMon.toLocaleDateString("es-GT", { weekday: "short", day: "numeric", month: "short" })} · 23:59`;

    const coursesById = getCourseMap();
    const pendingMath = pendingTasks.filter(
      (t) => coursesById[t.course_id]?.career_id === "matematica"
    );

    document.getElementById("stat-monday").textContent = monText;
    document.getElementById("stat-monday-meta").textContent =
      pendingMath.length > 0
        ? `${pendingMath.length} tarea(s) de Matemática por entregar`
        : "Sin pendientes de Matemática registrados";

    const mondayCard = document.getElementById("stat-monday-card");
    mondayCard.classList.toggle("is-urgent", diffDays <= 1 || pendingMath.length > 0);
  }

  function renderTasks() {
    const coursesById = getCourseMap();
    const container = document.getElementById("tasks-list");
    const countBar = document.getElementById("tasks-count-bar");

    const filtered = state.tasks.filter((t) => {
      const course = coursesById[t.course_id];
      if (state.careerFilter !== "all" && course?.career_id !== state.careerFilter) {
        return false;
      }
      if (state.statusFilter !== "all" && t.status !== state.statusFilter) {
        return false;
      }
      return true;
    });

    const priorityRank = { alta: 0, media: 1, baja: 2 };
    const sorted = [...filtered].sort((a, b) => {
      const aDone = a.status === "entregada" ? 1 : 0;
      const bDone = b.status === "entregada" ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      const dateA = `${a.due_date || "9999-99-99"}T${a.due_time || "23:59"}`;
      const dateB = `${b.due_date || "9999-99-99"}T${b.due_time || "23:59"}`;
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return (priorityRank[a.priority] ?? 1) - (priorityRank[b.priority] ?? 1);
    });

    countBar.textContent = `Mostrando ${sorted.length} de ${state.tasks.length} tareas registradas`;

    if (sorted.length === 0) {
      container.innerHTML = `<div class="empty-state">No hay tareas que coincidan con el filtro seleccionado.</div>`;
      return;
    }

    container.innerHTML = sorted
      .map((t) => {
        const course = coursesById[t.course_id];
        const careerId = course?.career_id || "matematica";
        const careerLabel = careerId === "horticultura" ? "Horticultura" : "Ed. Física y Mat.";
        const status = t.status || "pendiente";
        const priority = t.priority || "media";
        const dueLabel = `${formatDateShort(t.due_date)} · ${t.due_time || "23:59"}`;

        return `
          <article class="task-card career-${escapeHtml(careerId)} ${status === "entregada" ? "is-done" : ""}">
            <div class="task-main">
              <div class="task-badges">
                <span class="career-badge badge-${escapeHtml(careerId)}">${escapeHtml(careerLabel)}</span>
                <span class="tag-chip">${escapeHtml(course?.short_name || t.course_id)}</span>
                <span class="tag-chip">${escapeHtml(t.type || "tarea")}</span>
                <span class="tag-chip priority-${escapeHtml(priority)}">Prioridad ${escapeHtml(priority)}</span>
              </div>
              <h3 class="task-title">${escapeHtml(t.title)}</h3>
              <div class="task-meta">
                <span>Entrega: <strong class="mono-tag">${escapeHtml(dueLabel)}</strong></span>
              </div>
              ${t.notes ? `<p class="task-notes">${escapeHtml(t.notes)}</p>` : ""}
            </div>
            <div class="task-actions">
              <button
                type="button"
                class="status-btn status-${escapeHtml(status)}"
                data-action="cycle-task"
                data-id="${escapeHtml(t.id)}"
                title="Clic para cambiar estado"
              >
                ${escapeHtml(STATUS_LABELS[status] || status)}
              </button>
              <button
                type="button"
                class="btn btn-danger-ghost"
                data-action="delete-task"
                data-id="${escapeHtml(t.id)}"
                aria-label="Eliminar tarea"
                title="Eliminar tarea"
              >
                &#10005;
              </button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderSaturdaySchedule() {
    const container = document.getElementById("saturday-schedule");
    const satCourses = state.courses
      .filter((c) => c.modality === "presencial")
      .sort((a, b) => (a.start_time || "").localeCompare(b.start_time || ""));

    const slots = [];
    let breakAdded = false;
    for (const c of satCourses) {
      if (!breakAdded && (c.start_time || "") >= "13:00") {
        slots.push({ isBreak: true });
        breakAdded = true;
      }
      slots.push({ isBreak: false, course: c });
    }
    if (!breakAdded && satCourses.length > 0) {
      slots.push({ isBreak: true });
    }

    container.innerHTML = slots
      .map((slot) => {
        if (slot.isBreak) {
          return `
            <div class="timeline-item is-break">
              <div class="timeline-time">12:05<br>13:00</div>
              <div class="timeline-body">
                <h3>Receso / Almuerzo</h3>
                <p>Pausa del mediodía entre jornada matutina y vespertina.</p>
              </div>
            </div>
          `;
        }
        const c = slot.course;
        return `
          <div class="timeline-item">
            <div class="timeline-time">${escapeHtml(c.start_time)}<br>${escapeHtml(c.end_time)}</div>
            <div class="timeline-body">
              <h3>
                ${escapeHtml(c.name)}
                ${c.note_tag ? `<span class="tag-chip">${escapeHtml(c.note_tag)}</span>` : ""}
              </h3>
              <p>${escapeHtml(c.section)} &middot; ${escapeHtml(c.room)}</p>
              <p>${escapeHtml(c.professor)}</p>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderStudyBlocks() {
    const board = document.getElementById("study-blocks-board");
    board.innerHTML = DAYS_ORDER.map((day) => {
      const blocks = state.study_blocks.filter((b) => b.day === day);
      const blocksHtml =
        blocks.length === 0
          ? `<div class="empty-state" style="padding:14px 8px;font-size:0.8rem;">Sin bloques asignados</div>`
          : blocks
              .map((b) => {
                const careerClass =
                  b.career_id === "horticultura" ? "career-horticultura" : "career-matematica";
                const careerLabel =
                  b.career_id === "horticultura" ? "Horticultura" : "Ed. Física y Mat.";
                return `
                  <div class="study-chip ${careerClass}">
                    <div>
                      <div class="study-chip-time">${escapeHtml(b.time)} &middot; ${escapeHtml(careerLabel)}</div>
                      <div class="study-chip-focus">${escapeHtml(b.focus)}</div>
                    </div>
                    <button
                      type="button"
                      class="btn btn-danger-ghost"
                      data-action="delete-block"
                      data-id="${escapeHtml(b.id)}"
                      aria-label="Eliminar bloque"
                      title="Eliminar bloque"
                    >&#10005;</button>
                  </div>
                `;
              })
              .join("");

      return `
        <div class="day-col">
          <div class="day-col-header">
            <span>${escapeHtml(day)}</span>
            <span class="mono-tag">${blocks.length}</span>
          </div>
          ${blocksHtml}
        </div>
      `;
    }).join("");
  }

  function renderCourses() {
    const container = document.getElementById("courses-container");
    container.innerHTML = state.careers
      .map((career) => {
        const courses = state.courses.filter((c) => c.career_id === career.id);
        const badgeClass =
          career.id === "horticultura" ? "badge-horticultura" : "badge-matematica";
        const cardsHtml = courses
          .map((c) => {
            const scheduleText =
              c.modality === "presencial"
                ? `${c.day} ${c.start_time} - ${c.end_time}`
                : "Modalidad asincrónica · Entregas lunes 23:59";
            const count = c.files_count ?? 0;
            return `
              <article class="course-card career-${escapeHtml(c.career_id)}">
                <div>
                  <div class="course-card-top">
                    <span class="career-badge ${badgeClass}">${escapeHtml(c.section)}</span>
                    ${c.note_tag ? `<span class="tag-chip">${escapeHtml(c.note_tag)}</span>` : ""}
                  </div>
                  <h3>${escapeHtml(c.name)}</h3>
                  <div class="course-details">
                    <span><strong>Docente:</strong> ${escapeHtml(c.professor)}</span>
                    <span><strong>Ubicación:</strong> ${escapeHtml(c.room)}</span>
                    <span><strong>Horario:</strong> ${escapeHtml(scheduleText)}</span>
                  </div>
                </div>
                <div class="course-card-footer">
                  <span class="files-pill">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                      <polyline points="14 2 14 8 20 8"/>
                    </svg>
                    ${count} archivo${count === 1 ? "" : "s"} .md
                  </span>
                  <button
                    type="button"
                    class="btn btn-ghost"
                    data-action="open-course"
                    data-id="${escapeHtml(c.id)}"
                  >
                    Ver apuntes / Crear
                  </button>
                </div>
              </article>
            `;
          })
          .join("");

        return `
          <section>
            <div class="career-section-header">
              <div>
                <span class="career-badge ${badgeClass}">${escapeHtml(career.semester)}</span>
                <h2>${escapeHtml(career.name)}</h2>
              </div>
              <span class="mono-tag">${escapeHtml(career.modality)}</span>
            </div>
            <div class="courses-grid">${cardsHtml}</div>
          </section>
        `;
      })
      .join("");
  }

  function computeCourseGrades(courseId) {
    const items = state.grades.filter((g) => g.course_id === courseId);
    let totalWeight = 0;
    let weightedSum = 0;
    let earnedPoints = 0;

    for (const g of items) {
      const weight = Number(g.weight) || 0;
      const score = Number(g.score) || 0;
      const maxScore = Number(g.max_score) || 100;
      const pct = maxScore > 0 ? (score / maxScore) * 100 : 0;
      totalWeight += weight;
      weightedSum += pct * weight;
      earnedPoints += (pct / 100) * weight;
    }

    const weightedAvg = totalWeight > 0 ? weightedSum / totalWeight : null;
    return { items, totalWeight, weightedAvg, earnedPoints };
  }

  function renderGrades() {
    const summaryEl = document.getElementById("grades-summary");
    const listEl = document.getElementById("grades-list");

    const courseStats = state.courses.map((c) => ({
      course: c,
      ...computeCourseGrades(c.id),
    }));

    const gradedCourses = courseStats.filter((s) => s.items.length > 0);
    const overallAvg =
      gradedCourses.length > 0
        ? gradedCourses.reduce((acc, s) => acc + (s.weightedAvg ?? 0), 0) / gradedCourses.length
        : null;

    summaryEl.innerHTML = `
      <div class="mini-kpi">
        <span>Evaluaciones registradas</span>
        <strong>${state.grades.length}</strong>
      </div>
      <div class="mini-kpi">
        <span>Materias con notas</span>
        <strong>${gradedCourses.length} / ${state.courses.length}</strong>
      </div>
      <div class="mini-kpi">
        <span>Promedio general ponderado</span>
        <strong>${overallAvg !== null ? `${overallAvg.toFixed(1)} / 100` : "—"}</strong>
      </div>
    `;

    // Show graded courses first, then remaining courses
    const ordered = [
      ...courseStats.filter((s) => s.items.length > 0),
      ...courseStats.filter((s) => s.items.length === 0),
    ];

    listEl.innerHTML = ordered
      .map(({ course, items, totalWeight, weightedAvg, earnedPoints }) => {
        const badgeClass =
          course.career_id === "horticultura" ? "badge-horticultura" : "badge-matematica";
        const avgText = weightedAvg !== null ? `${weightedAvg.toFixed(1)} / 100` : "Sin notas";
        const isLow = weightedAvg !== null && weightedAvg < 61;

        if (items.length === 0) {
          return `
            <article class="grade-course-card">
              <div class="grade-course-head" style="margin-bottom:0;">
                <div>
                  <span class="career-badge ${badgeClass}">${escapeHtml(course.short_name)}</span>
                  <h3 style="margin-top:4px;">${escapeHtml(course.name)}</h3>
                </div>
                <span class="mono-tag">Sin evaluaciones registradas</span>
              </div>
            </article>
          `;
        }

        const rowsHtml = items
          .map((g) => {
            const max = Number(g.max_score) || 100;
            const contribution = ((Number(g.score) || 0) / max) * (Number(g.weight) || 0);
            return `
              <tr>
                <td>${escapeHtml(g.title)}</td>
                <td class="mono-tag">${escapeHtml(g.weight)}%</td>
                <td>
                  <input
                    type="number"
                    class="inline-score-input"
                    min="0"
                    step="0.1"
                    value="${escapeHtml(g.score)}"
                    data-action="update-grade-score"
                    data-id="${escapeHtml(g.id)}"
                    aria-label="Nota para ${escapeHtml(g.title)}"
                  > / ${escapeHtml(max)}
                </td>
                <td class="mono-tag">${contribution.toFixed(1)} pts</td>
                <td>
                  <button
                    type="button"
                    class="btn btn-danger-ghost"
                    data-action="delete-grade"
                    data-id="${escapeHtml(g.id)}"
                    aria-label="Eliminar evaluación"
                  >&#10005;</button>
                </td>
              </tr>
            `;
          })
          .join("");

        return `
          <article class="grade-course-card">
            <div class="grade-course-head">
              <div>
                <span class="career-badge ${badgeClass}">${escapeHtml(course.short_name)}</span>
                <h3 style="margin-top:4px;">${escapeHtml(course.name)}</h3>
              </div>
              <div class="grade-avg-box">
                <span class="mono-tag">Acumulado: ${earnedPoints.toFixed(1)} / ${totalWeight.toFixed(0)}%</span>
                <span class="avg-pill ${isLow ? "low" : ""}">Prom: ${avgText}</span>
              </div>
            </div>
            <table class="grade-table">
              <thead>
                <tr>
                  <th>Evaluación</th>
                  <th>Peso</th>
                  <th>Nota</th>
                  <th>Aporte</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </article>
        `;
      })
      .join("");
  }

  // ---------- Course Modal & Reader ----------
  const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);

  function getFileExtension(pathStr) {
    const clean = String(pathStr || "").split("?")[0].split("#")[0];
    const dotIdx = clean.lastIndexOf(".");
    return dotIdx >= 0 ? clean.slice(dotIdx).toLowerCase() : "";
  }

  function getExtBadgeInfo(ext) {
    if (ext === ".md") return { label: "MD", cls: "ext-md" };
    if (ext === ".pdf") return { label: "PDF", cls: "ext-pdf" };
    if (IMAGE_EXTS.has(ext)) return { label: ext.slice(1).toUpperCase(), cls: "ext-img" };
    return { label: ext ? ext.slice(1).toUpperCase() : "FILE", cls: "" };
  }

  function normalizeRelPath(pathStr) {
    const parts = String(pathStr || "").replace(/\\/g, "/").split("/");
    const stack = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (stack.length > 0) stack.pop();
      } else {
        stack.push(part);
      }
    }
    return stack.join("/");
  }

  function getParentDir(relPath) {
    const idx = String(relPath || "").lastIndexOf("/");
    return idx >= 0 ? relPath.slice(0, idx) : "";
  }

  function resolveEmbedPath(rawTarget, currentRelPath) {
    const cleanTarget = String(rawTarget || "").split("|")[0].split("#")[0].trim();
    if (!cleanTarget) return "";
    const lowerTarget = cleanTarget.toLowerCase();

    for (const f of state.modalCourseFiles) {
      const fNameLower = String(f.name || "").toLowerCase();
      const fBaseLower = fNameLower.split("/").pop();
      if (
        String(f.rel_path || "").toLowerCase() === lowerTarget ||
        fNameLower === lowerTarget ||
        fBaseLower === lowerTarget
      ) {
        return f.rel_path;
      }
    }

    const noteDir = getParentDir(currentRelPath);
    if (noteDir && !cleanTarget.includes("/")) {
      return normalizeRelPath(`${noteDir}/${cleanTarget}`);
    }
    if (noteDir && (cleanTarget.startsWith("./") || cleanTarget.startsWith("../"))) {
      return normalizeRelPath(`${noteDir}/${cleanTarget}`);
    }

    const activeCourse = getCourseMap()[state.activeCourseId];
    if (activeCourse?.folder_path && !cleanTarget.startsWith(activeCourse.folder_path)) {
      return normalizeRelPath(`${activeCourse.folder_path}/${cleanTarget}`);
    }
    return normalizeRelPath(cleanTarget);
  }

  function resolveWikilinkTarget(rawTarget, currentRelPath) {
    const withoutAlias = String(rawTarget || "").split("|")[0];
    const targetPart = withoutAlias.split("#")[0].trim();
    if (!targetPart) return null;

    const targetLower = targetPart.toLowerCase();
    const targetNoExt = targetLower.endsWith(".md") ? targetLower.slice(0, -3) : targetLower;
    const noteDir = getParentDir(currentRelPath);
    const activeCourse =
      getCourseMap()[state.activeCourseId] ||
      state.courses.find((c) => String(currentRelPath || "").startsWith(`${c.folder_path}/`));
    const coursePrefix = activeCourse ? `${activeCourse.folder_path}/` : "";

    // 1. Exact rel_path or relative path match in graphNodes
    if (noteDir) {
      const relCand = normalizeRelPath(
        `${noteDir}/${targetPart.endsWith(".md") ? targetPart : `${targetPart}.md`}`
      ).toLowerCase();
      const relMatch = state.graphNodes.find(
        (n) => String(n.rel_path || "").toLowerCase() === relCand
      );
      if (relMatch) return relMatch;
    }

    const exactNode = state.graphNodes.find((n) => {
      const rp = String(n.rel_path || "").toLowerCase();
      return rp === targetLower || rp === `${targetNoExt}.md`;
    });
    if (exactNode) return exactNode;

    // 2. Prefer notes inside the current course
    if (coursePrefix) {
      const sameCourseGraph = state.graphNodes.find((n) => {
        if (!String(n.rel_path || "").startsWith(coursePrefix)) return false;
        const stem = String(n.stem || "").toLowerCase();
        return stem === targetNoExt || String(n.label || "").toLowerCase() === targetNoExt;
      });
      if (sameCourseGraph) return sameCourseGraph;

      const sameCourseFile = state.modalCourseFiles.find((f) => {
        if (f.ext !== ".md") return false;
        const fname = String(f.name || "").toLowerCase();
        const fnoExt = fname.endsWith(".md") ? fname.slice(0, -3) : fname;
        const fbase = fnoExt.split("/").pop();
        return fnoExt === targetNoExt || fbase === targetNoExt;
      });
      if (sameCourseFile) {
        return {
          rel_path: sameCourseFile.rel_path,
          label: sameCourseFile.name,
          career_id: activeCourse?.career_id || "",
          course_name: activeCourse?.short_name || activeCourse?.name || "",
        };
      }
    }

    // 3. Global stem or label match in graphNodes
    return (
      state.graphNodes.find((n) => {
        const stem = String(n.stem || "").toLowerCase();
        const label = String(n.label || "").toLowerCase();
        return stem === targetNoExt || label === targetNoExt;
      }) || null
    );
  }

  function renderKatexToString(latex, displayMode) {
    const clean = String(latex ?? "").trim();
    if (!clean) return "";
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        return window.katex.renderToString(clean, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
        });
      } catch (_err) {
        // Fallback below
      }
    }
    return displayMode
      ? `<pre class="md-code-block"><code>${escapeHtml(clean)}</code></pre>`
      : `<code class="md-inline-code">${escapeHtml(clean)}</code>`;
  }

  function buildEmbedHtml(rawTarget, currentRelPath) {
    const parts = String(rawTarget || "").split("|");
    const targetName = parts[0].split("#")[0].trim();
    const altText = (parts[1] || targetName).trim();
    const resolved = resolveEmbedPath(targetName, currentRelPath);
    const ext = getFileExtension(resolved);
    const fileUrl = getVaultAssetUrl(resolved);

    if (ext === ".pdf") {
      return `<figure class="reader-embed-figure"><iframe class="reader-pdf-frame reader-embed-pdf" src="${fileUrl}" title="${escapeHtml(altText)}"></iframe><figcaption>${escapeHtml(targetName)}</figcaption></figure>`;
    }
    if (IMAGE_EXTS.has(ext)) {
      return `<figure class="reader-embed-figure"><img class="reader-img-preview" src="${fileUrl}" alt="${escapeHtml(altText)}" loading="lazy"><figcaption>${escapeHtml(altText)}</figcaption></figure>`;
    }
    const noteMatch = resolveWikilinkTarget(targetName, currentRelPath);
    if (noteMatch) {
      return `<button type="button" class="md-wikilink" data-action="open-wikilink" data-target-path="${escapeHtml(noteMatch.rel_path)}" data-target-label="${escapeHtml(noteMatch.label)}" data-target-career="${escapeHtml(noteMatch.career_id || "")}" data-target-course="${escapeHtml(noteMatch.course_name || "")}">${escapeHtml(altText)}</button>`;
    }
    return `<span class="md-wikilink is-missing">${escapeHtml(targetName)}</span>`;
  }

  function buildWikilinkHtml(rawTarget, currentRelPath) {
    const parts = String(rawTarget || "").split("|");
    const targetSpec = parts[0].trim();
    const display = (parts[1] || targetSpec.split("#")[0]).trim();
    const match = resolveWikilinkTarget(targetSpec, currentRelPath);
    if (match) {
      return `<button type="button" class="md-wikilink" data-action="open-wikilink" data-target-path="${escapeHtml(match.rel_path)}" data-target-label="${escapeHtml(match.label)}" data-target-career="${escapeHtml(match.career_id || "")}" data-target-course="${escapeHtml(match.course_name || "")}">${escapeHtml(display)}</button>`;
    }
    return `<span class="md-wikilink is-missing" title="Nota no encontrada">${escapeHtml(display)}</span>`;
  }

  function renderMarkdownToHtml(markdownText, currentRelPath) {
    const tokens = [];
    const pushToken = (html) => {
      const idx = tokens.length;
      tokens.push(html);
      return `\uE000MDTOK${idx}\uE001`;
    };

    let src = String(markdownText ?? "").replace(/\r\n/g, "\n");

    // 1. Fenced code blocks
    src = src.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
      const cleanLang = String(lang || "").trim();
      const langTag = cleanLang
        ? `<div class="md-code-lang">${escapeHtml(cleanLang)}</div>`
        : "";
      return `\n${pushToken(
        `<pre class="md-code-block">${langTag}<code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`
      )}\n`;
    });

    // 2. Display math $$...$$
    src = src.replace(/\$\$([\s\S]*?)\$\$/g, (_m, latex) => {
      const rendered = renderKatexToString(latex, true);
      return pushToken(`<div class="md-math-block">${rendered}</div>`);
    });

    // 3. Inline code `...`
    src = src.replace(/`([^`\n]+)`/g, (_m, code) =>
      pushToken(`<code class="md-inline-code">${escapeHtml(code)}</code>`)
    );

    // 4. Inline math $...$
    src = src.replace(/(^|[^\\])\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (_m, prefix, latex) => {
      return `${prefix}${pushToken(renderKatexToString(latex, false))}`;
    });

    // 5. Obsidian embeds ![[...]]
    src = src.replace(/!\[\[([^\]]+)\]\]/g, (_m, inner) =>
      pushToken(buildEmbedHtml(inner, currentRelPath))
    );

    // 6. Standard markdown images ![alt](url)
    src = src.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, rawUrl) => {
      const url = String(rawUrl || "").trim();
      const isHttp = /^https?:\/\//i.test(url);
      const srcUrl = isHttp
        ? url
        : getVaultAssetUrl(resolveEmbedPath(url, currentRelPath));
      return pushToken(
        `<figure class="reader-embed-figure"><img class="reader-img-preview" src="${escapeHtml(srcUrl)}" alt="${escapeHtml(alt)}" loading="lazy"></figure>`
      );
    });

    // 7. Wikilinks [[...]]
    src = src.replace(/\[\[([^\]]+)\]\]/g, (_m, inner) =>
      pushToken(buildWikilinkHtml(inner, currentRelPath))
    );

    // 8. Standard markdown links [text](url)
    src = src.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, rawHref) => {
      const href = String(rawHref || "").trim();
      if (/^https?:\/\//i.test(href)) {
        return pushToken(
          `<a class="md-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`
        );
      }
      if (href.toLowerCase().endsWith(".md")) {
        const noteDir = getParentDir(currentRelPath);
        const targetPath = normalizeRelPath(noteDir ? `${noteDir}/${href}` : href);
        return pushToken(
          `<button type="button" class="md-wikilink" data-action="open-wikilink" data-target-path="${escapeHtml(targetPath)}" data-target-label="${escapeHtml(label)}">${escapeHtml(label)}</button>`
        );
      }
      return escapeHtml(label);
    });

    const restoreTokens = (html) =>
      html.replace(/\uE000MDTOK(\d+)\uE001/g, (_m, idxStr) => tokens[Number(idxStr)] || "");

    const formatInline = (text) => {
      let out = escapeHtml(text);
      out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
      out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
      return restoreTokens(out);
    };

    const isTableSeparator = (line) =>
      /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line) ||
      /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line);

    const splitTableRow = (line) => {
      const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
      return trimmed.split("|").map((cell) => cell.trim());
    };

    const lines = src.split("\n");
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // Standalone block token (code block / display math)
      if (/^\uE000MDTOK\d+\uE001$/.test(trimmed)) {
        blocks.push(restoreTokens(trimmed));
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        blocks.push("<hr>");
        i += 1;
        continue;
      }

      // Headings
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        blocks.push(`<h${level}>${formatInline(headingMatch[2])}</h${level}>`);
        i += 1;
        continue;
      }

      // Obsidian Callout or Blockquote
      if (trimmed.startsWith(">")) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i += 1;
        }
        const firstLine = quoteLines[0] || "";
        const calloutMatch = firstLine.match(/^\[!([A-Za-z]+)\]\s*(.*)$/);
        if (calloutMatch) {
          const kind = calloutMatch[1].toLowerCase();
          const kindClass = ["note", "tip", "important", "warning", "caution"].includes(kind)
            ? kind === "caution"
              ? "warning"
              : kind
            : "note";
          const title = calloutMatch[2].trim() || calloutMatch[1].toUpperCase();
          const bodyHtml = quoteLines
            .slice(1)
            .filter((l) => l.trim() !== "")
            .map((l) => `<p>${formatInline(l)}</p>`)
            .join("");
          blocks.push(
            `<div class="md-callout md-callout-${kindClass}"><div class="md-callout-title">${escapeHtml(title)}</div>${bodyHtml}</div>`
          );
        } else {
          const bodyHtml = quoteLines
            .map((l) => (l.trim() ? `<p>${formatInline(l)}</p>` : ""))
            .join("");
          blocks.push(`<blockquote class="md-blockquote">${bodyHtml}</blockquote>`);
        }
        continue;
      }

      // Tables
      if (
        trimmed.includes("|") &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        const headers = splitTableRow(lines[i]);
        i += 2; // Skip header + separator
        const rows = [];
        while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
          rows.push(splitTableRow(lines[i]));
          i += 1;
        }
        const thead = `<thead><tr>${headers
          .map((h) => `<th>${formatInline(h)}</th>`)
          .join("")}</tr></thead>`;
        const tbody = `<tbody>${rows
          .map(
            (r) =>
              `<tr>${headers
                .map((_, idx) => `<td>${formatInline(r[idx] || "")}</td>`)
                .join("")}</tr>`
          )
          .join("")}</tbody>`;
        blocks.push(`<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // Unordered / Task lists
      if (/^[-*]\s+/.test(trimmed)) {
        const items = [];
        let hasCheckboxes = false;
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          const itemText = lines[i].trim().replace(/^[-*]\s+/, "");
          const taskMatch = itemText.match(/^\[( |x|X)\]\s+(.*)$/);
          if (taskMatch) {
            hasCheckboxes = true;
            const checked = taskMatch[1].toLowerCase() === "x";
            items.push(
              `<li class="md-task-item${checked ? " is-checked" : ""}"><input type="checkbox" disabled${checked ? " checked" : ""}><span>${formatInline(taskMatch[2])}</span></li>`
            );
          } else {
            items.push(`<li>${formatInline(itemText)}</li>`);
          }
          i += 1;
        }
        blocks.push(
          `<ul class="${hasCheckboxes ? "md-task-list" : ""}">${items.join("")}</ul>`
        );
        continue;
      }

      // Ordered lists
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          const itemText = lines[i].trim().replace(/^\d+\.\s+/, "");
          items.push(`<li>${formatInline(itemText)}</li>`);
          i += 1;
        }
        blocks.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (
          !curTrim ||
          /^(#{1,4})\s+/.test(curTrim) ||
          curTrim.startsWith(">") ||
          /^[-*]\s+/.test(curTrim) ||
          /^\d+\.\s+/.test(curTrim) ||
          /^(-{3,}|\*{3,})$/.test(curTrim) ||
          /^\uE000MDTOK\d+\uE001$/.test(curTrim) ||
          (curTrim.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
        ) {
          break;
        }
        paraLines.push(formatInline(curTrim));
        i += 1;
      }
      if (paraLines.length > 0) {
        blocks.push(`<p>${paraLines.join("<br>")}</p>`);
      }
    }

    return `<div class="md-body">${blocks.join("\n")}</div>`;
  }

  function showModalListView() {
    const dialog = document.getElementById("course-modal-dialog");
    const listView = document.getElementById("modal-list-view");
    const readerView = document.getElementById("modal-reader-view");
    if (dialog) dialog.classList.remove("is-reading");
    if (listView) listView.hidden = false;
    if (readerView) readerView.hidden = true;
    state.modalReaderPath = null;
  }

  function showModalReaderView(title, relPath) {
    const dialog = document.getElementById("course-modal-dialog");
    const listView = document.getElementById("modal-list-view");
    const readerView = document.getElementById("modal-reader-view");
    const backBtn = document.getElementById("modal-reader-back");
    if (dialog) dialog.classList.add("is-reading");
    if (listView) listView.hidden = true;
    if (readerView) readerView.hidden = false;
    if (backBtn) {
      backBtn.textContent = state.activeCourseId ? "← Volver a archivos" : "← Cerrar lector";
    }
    document.getElementById("modal-reader-title").textContent = title || relPath;
    document.getElementById("modal-reader-path").textContent = relPath || "";
    state.modalReaderPath = relPath;
  }

  async function openFileInReader(relPath, displayName, extHint = "") {
    if (!relPath) return;
    const ext = extHint || getFileExtension(relPath);
    const title = displayName || relPath.split("/").pop() || relPath;
    showModalReaderView(title, relPath);

    const contentEl = document.getElementById("modal-reader-content");
    const assetUrl = getVaultAssetUrl(relPath);

    if (ext === ".pdf") {
      contentEl.innerHTML = `<iframe class="reader-pdf-frame" src="${assetUrl}" title="${escapeHtml(title)}"></iframe>`;
      return;
    }

    if (IMAGE_EXTS.has(ext)) {
      contentEl.innerHTML = `<div class="reader-img-wrap"><img class="reader-img-preview" src="${assetUrl}" alt="${escapeHtml(title)}"></div>`;
      return;
    }

    const fileUrl = getMarkdownApiUrl(relPath);
    contentEl.innerHTML = `<div class="empty-state">Cargando documento...</div>`;
    try {
      if (!state.graphLoaded) {
        loadGraph(false).catch(() => {});
      }
      const data = await api(fileUrl);
      if (data.type === "markdown") {
        contentEl.innerHTML = renderMarkdownToHtml(data.content || "", data.rel_path || relPath);
        contentEl.scrollTop = 0;
      } else {
        contentEl.innerHTML = `<div class="empty-state">Tipo de archivo no soportado en el lector.</div>`;
      }
    } catch (err) {
      contentEl.innerHTML = `<div class="empty-state">No se pudo abrir el archivo: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function openNoteInModal(relPath, title, careerId, courseName) {
    if (!relPath) return;
    const modal = document.getElementById("course-modal");
    const matchedCourse =
      state.courses.find((c) => relPath.startsWith(`${c.folder_path}/`)) ||
      state.courses.find((c) => c.short_name === courseName || c.name === courseName) ||
      null;

    state.activeCourseId = matchedCourse ? matchedCourse.id : null;

    const resolvedCareerId = matchedCourse?.career_id || careerId || "matematica";
    const career = getCareerMap()[resolvedCareerId];
    const badge = document.getElementById("modal-career-badge");
    badge.className = `career-badge badge-${resolvedCareerId}`;
    badge.textContent = career?.short_name || resolvedCareerId;

    if (matchedCourse) {
      document.getElementById("modal-course-title").textContent = matchedCourse.name;
      document.getElementById("modal-course-meta").textContent =
        `${matchedCourse.professor} · ${matchedCourse.room} · ${matchedCourse.folder_path}`;
      document.getElementById("doc-course-id").value = matchedCourse.id;
      refreshCourseFiles(matchedCourse.id).catch(() => {});
    } else {
      document.getElementById("modal-course-title").textContent =
        courseName || title || "Nota de estudio";
      document.getElementById("modal-course-meta").textContent = relPath;
      document.getElementById("doc-course-id").value = "";
      state.modalCourseFiles = [];
    }

    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    await openFileInReader(relPath, title || relPath.split("/").pop(), getFileExtension(relPath));
  }

  window.openNoteInModal = openNoteInModal;

  async function openCourseModal(courseId) {
    state.activeCourseId = courseId;
    const modal = document.getElementById("course-modal");
    const course = getCourseMap()[courseId];
    if (!course) return;

    const career = getCareerMap()[course.career_id];
    const badge = document.getElementById("modal-career-badge");
    badge.className = `career-badge badge-${course.career_id}`;
    badge.textContent = career?.short_name || course.career_id;

    document.getElementById("modal-course-title").textContent = course.name;
    document.getElementById("modal-course-meta").textContent =
      `${course.professor} · ${course.room} · ${course.folder_path}`;
    document.getElementById("doc-course-id").value = course.id;
    document.getElementById("doc-title").value = "";

    showModalListView();
    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    await refreshCourseFiles(courseId);
  }

  async function refreshCourseFiles(courseId) {
    const listEl = document.getElementById("modal-files-list");
    const countEl = document.getElementById("modal-files-count");
    listEl.innerHTML = `<div class="empty-state">Cargando archivos...</div>`;
    try {
      const courseFilesUrl = state.isStaticMode
        ? `./static-api/course-files/${encodeURIComponent(courseId)}.json`
        : `/api/course-files?course_id=${encodeURIComponent(courseId)}`;
      const data = await api(courseFilesUrl);
      const files = data.files || [];
      state.modalCourseFiles = files;
      countEl.textContent = `${files.length} archivo${files.length === 1 ? "" : "s"}`;
      if (files.length === 0) {
        listEl.innerHTML = `<div class="empty-state">Aún no hay archivos en esta carpeta.</div>`;
        return;
      }
      listEl.innerHTML = files
        .map((f) => {
          const ext = f.ext || getFileExtension(f.rel_path || f.name);
          const badge = getExtBadgeInfo(ext);
          return `
          <div class="file-row is-clickable" role="button" tabindex="0" data-action="open-file" data-rel-path="${escapeHtml(f.rel_path)}" data-name="${escapeHtml(f.name)}" data-ext="${escapeHtml(ext)}">
            <div class="file-row-main">
              <div class="file-name">${escapeHtml(f.name)}</div>
              <div class="file-path">${escapeHtml(f.rel_path)}</div>
            </div>
            <div class="file-row-actions">
              <span class="file-ext-badge ${badge.cls}">${badge.label}</span>
              <span class="btn btn-ghost file-open-btn">Abrir</span>
            </div>
          </div>
        `;
        })
        .join("");
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state">Error al cargar archivos: ${escapeHtml(err.message)}</div>`;
    }
  }

  function closeCourseModal() {
    const modal = document.getElementById("course-modal");
    modal.hidden = true;
    modal.setAttribute("aria-hidden", "true");
    showModalListView();
    state.activeCourseId = null;
  }

  // ---------- Exercises Module ----------
  function getFilteredExercises() {
    return state.exercises.filter((ex) => {
      if (state.exCourseFilter !== "all" && ex.cursoId !== state.exCourseFilter) {
        return false;
      }
      if (state.exFilterGuide !== "all" && (ex.guia || "").trim() !== state.exFilterGuide) {
        return false;
      }
      if (state.exCategoryFilter !== "all" && ex.categoria !== state.exCategoryFilter) {
        return false;
      }
      return true;
    });
  }

  function getActiveExercise() {
    return state.exercises.find((e) => e.id === state.activeExerciseId) || null;
  }

  function renderExercises() {
    renderExercisesList();
    renderExerciseViewer();
  }

  function renderExercisesList() {
    const listEl = document.getElementById("exercises-list");
    const countBar = document.getElementById("exercises-count-bar");
    if (!listEl || !countBar) return;

    const coursesById = getCourseMap();
    const filtered = getFilteredExercises();
    countBar.textContent = `${filtered.length} ejercicio${filtered.length === 1 ? "" : "s"}`;

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No hay ejercicios que coincidan con el filtro actual.</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((ex) => {
        const course = coursesById[ex.cursoId];
        const careerId = course?.career_id || "matematica";
        const catKey = EX_CATEGORY_LABELS[ex.categoria] ? ex.categoria : "calculo";
        const catLabel = EX_CATEGORY_LABELS[catKey] || ex.categoria || "General";
        const guideLabel = ex.guia || "Sin guía";
        const stepsCount = Array.isArray(ex.pasos) ? ex.pasos.length : 0;
        const isActive = ex.id === state.activeExerciseId;

        return `
          <div class="exercise-item${isActive ? " active" : ""}" data-action="select-exercise" data-id="${escapeHtml(ex.id)}" role="button" tabindex="0">
            <div class="ex-item-main">
              <div class="ex-item-badges">
                <span class="career-badge badge-${escapeHtml(careerId)}">${escapeHtml(course?.name || ex.cursoId)}</span>
                <span class="tag-chip cat-${escapeHtml(catKey)}">${escapeHtml(catLabel)}</span>
                <span class="guide-badge">${escapeHtml(guideLabel)}</span>
              </div>
              <h3 class="ex-item-title">${escapeHtml(ex.tema)}</h3>
              <div class="ex-item-meta">
                <span class="mono-tag">${stepsCount} paso${stepsCount === 1 ? "" : "s"}</span>
              </div>
            </div>
            <button type="button" class="btn btn-danger-ghost" data-action="delete-exercise" data-id="${escapeHtml(ex.id)}" title="Eliminar ejercicio" aria-label="Eliminar ejercicio">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                <path d="M10 11v6M14 11v6"/>
              </svg>
            </button>
          </div>
        `;
      })
      .join("");
  }

  function renderFormula(container, latex) {
    container.innerHTML = "";
    const text = String(latex ?? "").trim();
    if (!text) {
      const empty = document.createElement("span");
      empty.className = "text-muted";
      empty.textContent = "Sin fórmula en este paso";
      container.appendChild(empty);
      return;
    }

    if (window.katex && typeof window.katex.render === "function") {
      try {
        window.katex.render(text, container, {
          displayMode: true,
          throwOnError: false,
        });
        return;
      } catch (_err) {
        // Fallback below
      }
    }

    const code = document.createElement("code");
    code.className = "formula-fallback";
    code.textContent = text;
    container.appendChild(code);
  }

  function compileCurveFn(expr) {
    if (typeof expr !== "string") return null;
    const trimmed = expr.trim();
    if (!trimmed || trimmed.length > 240) return null;
    if (!/^[0-9a-zA-Z_+\-*/%^().,\s]+$/.test(trimmed)) return null;

    const allowedIds = new Set([
      "x",
      "Math",
      "sin",
      "cos",
      "tan",
      "sqrt",
      "pow",
      "abs",
      "exp",
      "log",
      "PI",
      "E",
    ]);

    const mathMemberMatches = trimmed.match(/Math\.([a-zA-Z_][a-zA-Z0-9_]*)/g) || [];
    for (const m of mathMemberMatches) {
      const prop = m.slice(5);
      if (!allowedIds.has(prop) || prop === "x" || prop === "Math") {
        return null;
      }
    }

    const idMatches = trimmed.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
    for (const id of idMatches) {
      if (!allowedIds.has(id)) return null;
    }

    const normalized = trimmed.replace(/\^/g, "**");
    try {
      const fn = new Function(
        "x",
        "sin",
        "cos",
        "tan",
        "sqrt",
        "pow",
        "abs",
        "exp",
        "log",
        "PI",
        "E",
        `"use strict"; return (${normalized});`
      );
      return (xVal) => {
        try {
          const y = fn(
            xVal,
            Math.sin,
            Math.cos,
            Math.tan,
            Math.sqrt,
            Math.pow,
            Math.abs,
            Math.exp,
            Math.log,
            Math.PI,
            Math.E
          );
          return typeof y === "number" && Number.isFinite(y) ? y : NaN;
        } catch (_e) {
          return NaN;
        }
      };
    } catch (_err) {
      return null;
    }
  }

  function niceTickStep(range, targetTicks = 6) {
    if (!Number.isFinite(range) || range <= 0) return 1;
    const raw = range / targetTicks;
    const pow10 = Math.pow(10, Math.floor(Math.log10(raw)));
    const frac = raw / pow10;
    let nice = 1;
    if (frac >= 5) nice = 5;
    else if (frac >= 2.5) nice = 2.5;
    else if (frac >= 2) nice = 2;
    return nice * pow10;
  }

  function formatTick(val) {
    if (Math.abs(val) < 1e-9) return "0";
    const rounded = Math.round(val * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  }

  function buildSvgLabel(x, y, text, color = "#e2e8f0", anchor = "start") {
    if (!text) return "";
    const safeText = escapeHtml(text);
    const estWidth = Math.max(24, String(text).length * 6.5 + 10);
    const rectX =
      anchor === "middle" ? x - estWidth / 2 : anchor === "end" ? x - estWidth : x;
    return `
      <g class="svg-label-group">
        <rect x="${rectX.toFixed(1)}" y="${(y - 11).toFixed(1)}" width="${estWidth.toFixed(1)}" height="16" rx="4" fill="#090e1ad9" stroke="${escapeHtml(color)}55" stroke-width="0.8"/>
        <text x="${(rectX + estWidth / 2).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" fill="${escapeHtml(color)}" font-size="10.5" font-weight="600" font-family="ui-monospace, monospace">${safeText}</text>
      </g>
    `;
  }

  function clearAlgebraAnimations() {
    if (state.exAlgRafId !== null) {
      cancelAnimationFrame(state.exAlgRafId);
      state.exAlgRafId = null;
    }
    if (Array.isArray(state.exAlgTimers)) {
      for (const tid of state.exAlgTimers) {
        clearTimeout(tid);
      }
    }
    state.exAlgTimers = [];
  }

  function normalizeAlgebraRole(rol) {
    const allowed = new Set(["foco", "secundario", "exito", "op", "normal"]);
    return allowed.has(rol) ? rol : "normal";
  }

  function renderAlgebraTokensHtml(tokens, isResult = false) {
    return (Array.isArray(tokens) ? tokens : [])
      .map((tok, idx) => {
        const text = escapeHtml(tok?.texto ?? "");
        const role = normalizeAlgebraRole(tok?.rol);
        const idAttr = !isResult && tok?.id ? ` data-token-id="${escapeHtml(tok.id)}"` : "";
        const resClass = isResult ? " ex-alg-res-token" : "";
        const idxAttr = isResult ? ` data-res-idx="${idx}"` : "";
        return `<span class="ex-alg-token ex-alg-token--${role}${resClass}"${idAttr}${idxAttr}>${text}</span>`;
      })
      .join("");
  }

  function buildAlgebraStage(container, visual) {
    clearAlgebraAnimations();
    const v = visual && typeof visual === "object" ? visual : {};
    const accion = escapeHtml(v.accion || "");
    const accionDetalle = escapeHtml(v.accionDetalle || "");
    const origenTokens = Array.isArray(v.origenTokens) ? v.origenTokens : [];
    const conexiones = Array.isArray(v.conexiones) ? v.conexiones : [];
    const resultadoTokens = Array.isArray(v.resultadoTokens) ? v.resultadoTokens : [];
    const topSpace = Math.min(88, 26 + conexiones.length * 14);

    container.innerHTML = `
      <div class="ex-alg-header">
        <div class="ex-alg-action">
          ${accion ? `<span class="ex-alg-verb">${accion}</span>` : ""}
          ${accionDetalle ? `<span class="ex-alg-detail">${accionDetalle}</span>` : ""}
        </div>
        <button type="button" class="ex-alg-replay-btn" title="Repetir animación del paso" aria-label="Repetir animación del paso">
          <span class="ex-alg-replay-icon" aria-hidden="true">↻</span>
        </button>
      </div>
      <div class="ex-alg-body">
        <div class="ex-alg-origen-wrap" style="padding-top: ${topSpace}px;">
          <svg class="ex-alg-arcs-svg" aria-hidden="true"></svg>
          <div class="ex-alg-row ex-alg-origen-row">
            ${renderAlgebraTokensHtml(origenTokens, false)}
          </div>
        </div>
        ${
          resultadoTokens.length > 0
            ? `
          <div class="ex-alg-result-wrap">
            <span class="ex-alg-equals" aria-hidden="true">=</span>
            <div class="ex-alg-row ex-alg-result-row">
              ${renderAlgebraTokensHtml(resultadoTokens, true)}
            </div>
          </div>
        `
            : ""
        }
      </div>
    `;

    const replayBtn = container.querySelector(".ex-alg-replay-btn");
    if (replayBtn) {
      replayBtn.addEventListener("click", () => {
        stopExercisePlayback();
        buildAlgebraStage(container, v);
      });
    }

    const wrapEl = container.querySelector(".ex-alg-origen-wrap");
    const arcsSvg = container.querySelector(".ex-alg-arcs-svg");
    const resEls = Array.from(container.querySelectorAll(".ex-alg-res-token"));

    state.exAlgRafId = requestAnimationFrame(() => {
      state.exAlgRafId = null;

      // Measure and draw animated dotted brackets over source tokens
      if (wrapEl && arcsSvg && conexiones.length > 0) {
        const wrapRect = wrapEl.getBoundingClientRect();
        const tokenMap = new Map();
        wrapEl.querySelectorAll("[data-token-id]").forEach((el) => {
          const key = el.getAttribute("data-token-id");
          if (key) tokenMap.set(key, el);
        });

        const measured = [];
        conexiones.forEach((conn, idx) => {
          const fromEl = conn?.desde ? tokenMap.get(String(conn.desde)) : null;
          const toEl = conn?.hasta ? tokenMap.get(String(conn.hasta)) : null;
          if (!fromEl || !toEl) return;
          const fr = fromEl.getBoundingClientRect();
          const tr = toEl.getBoundingClientRect();
          const x1 = fr.left + fr.width / 2 - wrapRect.left;
          const y1 = fr.top - wrapRect.top - 5;
          const x2 = tr.left + tr.width / 2 - wrapRect.left;
          const y2 = tr.top - wrapRect.top - 5;
          measured.push({
            idx,
            x1,
            y1,
            x2,
            y2,
            span: Math.abs(x2 - x1),
            color: conn.color || "#fb7185",
            delayMs: Math.max(0, Number(conn.delayMs) || 0),
          });
        });

        // Assign bracket heights by span so nested connections do not overlap
        const bySpan = [...measured].sort((a, b) => a.span - b.span || a.idx - b.idx);
        const maxLane = Math.max(0, bySpan.length - 1);
        const laneSpace = bySpan.length > 1 ? Math.min(13, Math.floor((topSpace - 20) / maxLane)) : 12;
        bySpan.forEach((item, lane) => {
          item.rise = 13 + lane * laneSpace;
        });

        const defsParts = [];
        const groupParts = [];
        const w = Math.max(1, Math.round(wrapRect.width));
        const h = Math.max(1, Math.round(wrapRect.height));
        arcsSvg.setAttribute("viewBox", `0 0 ${w} ${h}`);

        for (const item of measured) {
          const { idx, x1, y1, x2, y2, rise, color } = item;
          const safeColor = escapeHtml(color);
          const topBase = Math.min(y1, y2);
          const yTop = Math.max(4, topBase - rise);
          const dx = x2 - x1;
          let d;
          if (Math.abs(dx) < 4) {
            d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
          } else {
            const dir = dx > 0 ? 1 : -1;
            const r = Math.min(10, Math.abs(dx) / 2, Math.max(2, topBase - yTop - 2));
            d = [
              `M ${x1.toFixed(1)} ${y1.toFixed(1)}`,
              `L ${x1.toFixed(1)} ${(yTop + r).toFixed(1)}`,
              `Q ${x1.toFixed(1)} ${yTop.toFixed(1)} ${(x1 + dir * r).toFixed(1)} ${yTop.toFixed(1)}`,
              `L ${(x2 - dir * r).toFixed(1)} ${yTop.toFixed(1)}`,
              `Q ${x2.toFixed(1)} ${yTop.toFixed(1)} ${x2.toFixed(1)} ${(yTop + r).toFixed(1)}`,
              `L ${x2.toFixed(1)} ${y2.toFixed(1)}`,
            ].join(" ");
          }

          const maskId = `ex-alg-mask-${idx}`;
          defsParts.push(`
            <mask id="${maskId}">
              <path d="${d}" fill="none" stroke="#ffffff" stroke-width="8" stroke-linecap="round" class="ex-alg-mask-path"/>
            </mask>
          `);
          groupParts.push(`
            <g class="ex-alg-conn-group" data-conn-idx="${idx}">
              <path d="${d}" fill="none" stroke="${safeColor}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="4 4" mask="url(#${maskId})"/>
              <circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="2.8" fill="${safeColor}"/>
              <polygon points="${x2.toFixed(1)},${(y2 + 3.5).toFixed(1)} ${(x2 - 4).toFixed(1)},${(y2 - 3).toFixed(1)} ${(x2 + 4).toFixed(1)},${(y2 - 3).toFixed(1)}" fill="${safeColor}"/>
            </g>
          `);
        }

        arcsSvg.innerHTML = `<defs>${defsParts.join("")}</defs>${groupParts.join("")}`;

        // Initialize exact mask dash lengths and schedule delayed reveals
        for (const item of measured) {
          const group = arcsSvg.querySelector(`.ex-alg-conn-group[data-conn-idx="${item.idx}"]`);
          const maskPath = arcsSvg.querySelector(`#ex-alg-mask-${item.idx} .ex-alg-mask-path`);
          if (!group || !maskPath) continue;
          const totalLen = Math.ceil(maskPath.getTotalLength ? maskPath.getTotalLength() : 240) + 4;
          maskPath.style.strokeDasharray = `${totalLen}`;
          maskPath.style.strokeDashoffset = `${totalLen}`;
          void maskPath.getBoundingClientRect();

          const tid = setTimeout(() => {
            group.classList.add("is-revealed");
            maskPath.style.strokeDashoffset = "0";
          }, Math.max(25, item.delayMs));
          state.exAlgTimers.push(tid);
        }
      }

      // Schedule delayed entrance for result tokens
      resEls.forEach((el, idx) => {
        const delayMs = Math.max(0, Number(resultadoTokens[idx]?.delayMs) || 0);
        const tid = setTimeout(() => {
          el.classList.add("is-visible");
        }, Math.max(25, delayMs));
        state.exAlgTimers.push(tid);
      });
    });
  }

  function getOrCreateAlgebraStage(canvasBox, banner) {
    let stage = document.getElementById("ex-algebra-stage");
    if (!stage && canvasBox) {
      stage = document.createElement("div");
      stage.id = "ex-algebra-stage";
      stage.className = "ex-algebra-stage";
      stage.hidden = true;
      canvasBox.insertBefore(stage, banner);
    }
    return stage;
  }

  function renderExerciseSvg(visual) {
    clearAlgebraAnimations();

    const svg = document.getElementById("ex-svg-canvas");
    const banner = document.getElementById("ex-visual-banner");
    if (!svg || !banner) return;

    const v = visual && typeof visual === "object" ? visual : {};
    const algStage = getOrCreateAlgebraStage(svg.parentElement, banner);

    if (v.tipo === "algebra" && algStage) {
      svg.hidden = true;
      svg.innerHTML = "";
      algStage.hidden = false;
      buildAlgebraStage(algStage, v);

      if (v.etiqueta) {
        banner.textContent = v.etiqueta;
        banner.hidden = false;
      } else {
        banner.textContent = "";
        banner.hidden = true;
      }
      return;
    }

    if (algStage) {
      algStage.hidden = true;
      algStage.innerHTML = "";
    }
    svg.hidden = false;
    const W = 560;
    const H = 340;
    const pad = { top: 22, right: 24, bottom: 26, left: 38 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const xMin = Number.isFinite(Number(v.xMin)) ? Number(v.xMin) : -5;
    let xMax = Number.isFinite(Number(v.xMax)) ? Number(v.xMax) : 5;
    if (xMax <= xMin) xMax = xMin + 10;

    const yMin = Number.isFinite(Number(v.yMin)) ? Number(v.yMin) : -5;
    let yMax = Number.isFinite(Number(v.yMax)) ? Number(v.yMax) : 5;
    if (yMax <= yMin) yMax = yMin + 10;

    const scaleX = plotW / (xMax - xMin);
    const scaleY = plotH / (yMax - yMin);
    const toPxX = (x) => pad.left + (x - xMin) * scaleX;
    const toPxY = (y) => pad.top + (yMax - y) * scaleY;

    const gridParts = [];
    const xStep = niceTickStep(xMax - xMin, 7);
    const firstX = Math.ceil(xMin / xStep) * xStep;
    for (let x = firstX; x <= xMax + xStep * 0.001; x += xStep) {
      const px = toPxX(x);
      if (px < pad.left - 1 || px > W - pad.right + 1) continue;
      gridParts.push(`<line x1="${px.toFixed(1)}" y1="${pad.top}" x2="${px.toFixed(1)}" y2="${H - pad.bottom}" stroke="#1e293b" stroke-width="1"/>`);
      gridParts.push(`<text x="${px.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="10" font-family="ui-monospace, monospace">${escapeHtml(formatTick(x))}</text>`);
    }

    const yStep = niceTickStep(yMax - yMin, 5);
    const firstY = Math.ceil(yMin / yStep) * yStep;
    for (let y = firstY; y <= yMax + yStep * 0.001; y += yStep) {
      const py = toPxY(y);
      if (py < pad.top - 1 || py > H - pad.bottom + 1) continue;
      gridParts.push(`<line x1="${pad.left}" y1="${py.toFixed(1)}" x2="${W - pad.right}" y2="${py.toFixed(1)}" stroke="#1e293b" stroke-width="1"/>`);
      gridParts.push(`<text x="${pad.left - 6}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" fill="#64748b" font-size="10" font-family="ui-monospace, monospace">${escapeHtml(formatTick(y))}</text>`);
    }

    const axesParts = [];
    if (xMin <= 0 && xMax >= 0) {
      const ax = toPxX(0);
      axesParts.push(`<line x1="${ax.toFixed(1)}" y1="${pad.top}" x2="${ax.toFixed(1)}" y2="${H - pad.bottom}" stroke="#475569" stroke-width="1.5"/>`);
      axesParts.push(`<text x="${(ax + 6).toFixed(1)}" y="${pad.top + 11}" fill="#94a3b8" font-size="10.5" font-weight="700">y</text>`);
    }
    if (yMin <= 0 && yMax >= 0) {
      const ay = toPxY(0);
      axesParts.push(`<line x1="${pad.left}" y1="${ay.toFixed(1)}" x2="${W - pad.right}" y2="${ay.toFixed(1)}" stroke="#475569" stroke-width="1.5"/>`);
      axesParts.push(`<text x="${W - pad.right - 10}" y="${(ay - 6).toFixed(1)}" fill="#94a3b8" font-size="10.5" font-weight="700">x</text>`);
    }

    const shapes = [];
    const labels = [];

    // 1. Circulos
    for (const c of Array.isArray(v.circulos) ? v.circulos : []) {
      const cx = Number(c.cx);
      const cy = Number(c.cy);
      const r = Math.abs(Number(c.r));
      if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r)) continue;
      const color = c.color || "#38bdf8";
      const dash = c.dashed ? `stroke-dasharray="6 4"` : "";
      shapes.push(
        `<ellipse cx="${toPxX(cx).toFixed(1)}" cy="${toPxY(cy).toFixed(1)}" rx="${(r * scaleX).toFixed(1)}" ry="${(r * scaleY).toFixed(1)}" fill="${escapeHtml(color)}18" stroke="${escapeHtml(color)}" stroke-width="2" ${dash}/>`
      );
      if (c.label) {
        labels.push(buildSvgLabel(toPxX(cx) + 6, toPxY(cy + r) - 4, c.label, color, "start"));
      }
    }

    // 2. Curva
    if (v.curva) {
      const fn = compileCurveFn(v.curva);
      if (fn) {
        const samples = 220;
        const dx = (xMax - xMin) / samples;
        const yRange = yMax - yMin;
        let d = "";
        let prevY = null;
        let penUp = true;

        for (let i = 0; i <= samples; i++) {
          const x = xMin + i * dx;
          const y = fn(x);
          if (!Number.isFinite(y) || Math.abs(y) > Math.max(Math.abs(yMin), Math.abs(yMax)) + yRange * 4) {
            penUp = true;
            prevY = null;
            continue;
          }
          if (prevY !== null && Math.abs(y - prevY) > yRange * 1.4) {
            penUp = true;
          }
          const px = toPxX(x);
          const py = toPxY(y);
          d += `${penUp ? "M" : "L"}${px.toFixed(2)},${py.toFixed(2)} `;
          penUp = false;
          prevY = y;
        }
        if (d.trim()) {
          shapes.push(
            `<path d="${d.trim()}" fill="none" stroke="#60a5fa" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" class="svg-anim-line"/>`
          );
        }
      }
      if (v.curvaLabel) {
        labels.push(buildSvgLabel(W - pad.right - 6, pad.top + 14, v.curvaLabel, "#60a5fa", "end"));
      }
    }

    // 3. Rectas
    for (const r of Array.isArray(v.rectas) ? v.rectas : []) {
      const x1 = Number(r.x1), y1 = Number(r.y1), x2 = Number(r.x2), y2 = Number(r.y2);
      if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
      const color = r.color || "#38bdf8";
      const dash = r.dashed ? `stroke-dasharray="6 4"` : `class="svg-anim-line"`;
      shapes.push(
        `<line x1="${toPxX(x1).toFixed(1)}" y1="${toPxY(y1).toFixed(1)}" x2="${toPxX(x2).toFixed(1)}" y2="${toPxY(y2).toFixed(1)}" stroke="${escapeHtml(color)}" stroke-width="2.2" ${dash}/>`
      );
      if (r.label) {
        const mx = Math.min(Math.max(toPxX((x1 + x2) / 2) + 6, pad.left + 10), W - pad.right - 10);
        const my = Math.min(Math.max(toPxY((y1 + y2) / 2) - 8, pad.top + 16), H - pad.bottom - 6);
        labels.push(buildSvgLabel(mx, my, r.label, color, "start"));
      }
    }

    // 4. Segmentos
    for (const s of Array.isArray(v.segmentos) ? v.segmentos : []) {
      const x1 = Number(s.x1), y1 = Number(s.y1), x2 = Number(s.x2), y2 = Number(s.y2);
      if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
      const color = s.color || "#10b981";
      const px1 = toPxX(x1), py1 = toPxY(y1), px2 = toPxX(x2), py2 = toPxY(y2);
      const dash = s.dashed ? `stroke-dasharray="5 4"` : "";
      shapes.push(
        `<line x1="${px1.toFixed(1)}" y1="${py1.toFixed(1)}" x2="${px2.toFixed(1)}" y2="${py2.toFixed(1)}" stroke="${escapeHtml(color)}" stroke-width="2.6" stroke-linecap="round" ${dash}/>`
      );
      shapes.push(`<circle cx="${px1.toFixed(1)}" cy="${py1.toFixed(1)}" r="3" fill="${escapeHtml(color)}"/>`);
      shapes.push(`<circle cx="${px2.toFixed(1)}" cy="${py2.toFixed(1)}" r="3" fill="${escapeHtml(color)}"/>`);
      if (s.label) {
        labels.push(buildSvgLabel((px1 + px2) / 2, (py1 + py2) / 2 - 8, s.label, color, "middle"));
      }
    }

    // 5. Vectores (with computed arrowheads matching color)
    for (const vec of Array.isArray(v.vectores) ? v.vectores : []) {
      const x1 = Number(vec.x1), y1 = Number(vec.y1), x2 = Number(vec.x2), y2 = Number(vec.y2);
      if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
      const color = vec.color || "#f59e0b";
      const px1 = toPxX(x1), py1 = toPxY(y1), px2 = toPxX(x2), py2 = toPxY(y2);
      const dx = px2 - px1;
      const dy = py2 - py1;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const angle = Math.atan2(dy, dx);
      const headLen = Math.min(12, len * 0.45);
      const headAngle = Math.PI / 6.5;
      const shaftEndX = px2 - (headLen * 0.75) * Math.cos(angle);
      const shaftEndY = py2 - (headLen * 0.75) * Math.sin(angle);
      const leftX = px2 - headLen * Math.cos(angle - headAngle);
      const leftY = py2 - headLen * Math.sin(angle - headAngle);
      const rightX = px2 - headLen * Math.cos(angle + headAngle);
      const rightY = py2 - headLen * Math.sin(angle + headAngle);

      shapes.push(
        `<line x1="${px1.toFixed(1)}" y1="${py1.toFixed(1)}" x2="${shaftEndX.toFixed(1)}" y2="${shaftEndY.toFixed(1)}" stroke="${escapeHtml(color)}" stroke-width="2.6" stroke-linecap="round"/>`
      );
      shapes.push(
        `<polygon points="${px2.toFixed(1)},${py2.toFixed(1)} ${leftX.toFixed(1)},${leftY.toFixed(1)} ${rightX.toFixed(1)},${rightY.toFixed(1)}" fill="${escapeHtml(color)}"/>`
      );
      if (vec.label) {
        labels.push(buildSvgLabel((px1 + px2) / 2 + 6, (py1 + py2) / 2 - 8, vec.label, color, "start"));
      }
    }

    // 6. Puntos
    for (const pt of Array.isArray(v.puntos) ? v.puntos : []) {
      const px = Number(pt.x), py = Number(pt.y);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      const color = pt.color || "#10b981";
      const sx = toPxX(px);
      const sy = toPxY(py);
      shapes.push(
        `<circle class="svg-point-ring" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="6" fill="none" stroke="${escapeHtml(color)}" stroke-width="2"/>`
      );
      shapes.push(
        `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="5" fill="${escapeHtml(color)}" stroke="#090e1a" stroke-width="1.6"/>`
      );
      if (pt.label) {
        const anchor = sx > W - pad.right - 90 ? "end" : "start";
        const lx = anchor === "end" ? sx - 9 : sx + 9;
        const ly = sy < pad.top + 24 ? sy + 16 : sy - 8;
        labels.push(buildSvgLabel(lx, ly, pt.label, color, anchor));
      }
    }

    svg.innerHTML = `
      <defs>
        <clipPath id="ex-plot-clip">
          <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="4"/>
        </clipPath>
      </defs>
      <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" rx="4" fill="#0d1424" stroke="#1e293b" stroke-width="1"/>
      ${gridParts.join("")}
      ${axesParts.join("")}
      <g clip-path="url(#ex-plot-clip)">
        ${shapes.join("")}
      </g>
      ${labels.join("")}
    `;

    if (v.etiqueta) {
      banner.textContent = v.etiqueta;
      banner.hidden = false;
    } else {
      banner.textContent = "";
      banner.hidden = true;
    }
  }

  function updatePlayButtonUi() {
    const labelEl = document.getElementById("ex-play-label");
    const iconEl = document.getElementById("ex-play-icon");
    const btnEl = document.getElementById("ex-btn-play");
    if (!labelEl || !iconEl || !btnEl) return;

    if (state.exPlaying) {
      labelEl.textContent = "Pausar";
      btnEl.classList.remove("btn-emerald");
      btnEl.classList.add("btn-ghost");
      iconEl.innerHTML = `<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>`;
    } else {
      labelEl.textContent = "Reproducir";
      btnEl.classList.remove("btn-ghost");
      btnEl.classList.add("btn-emerald");
      iconEl.innerHTML = `<polygon points="5 3 19 12 5 21 5 3"/>`;
    }
  }

  function stopExercisePlayback() {
    if (state.exTimerId) {
      clearInterval(state.exTimerId);
      state.exTimerId = null;
    }
    state.exPlaying = false;
    updatePlayButtonUi();
  }

  function startExercisePlayback() {
    const ex = getActiveExercise();
    const steps = Array.isArray(ex?.pasos) ? ex.pasos : [];
    if (steps.length === 0) return;

    stopExercisePlayback();
    if (state.activeStepIndex >= steps.length - 1) {
      state.activeStepIndex = 0;
      renderExerciseViewer();
    }

    state.exPlaying = true;
    updatePlayButtonUi();

    state.exTimerId = setInterval(() => {
      const currentEx = getActiveExercise();
      const total = Array.isArray(currentEx?.pasos) ? currentEx.pasos.length : 0;
      if (!currentEx || total === 0) {
        stopExercisePlayback();
        return;
      }
      if (state.activeStepIndex < total - 1) {
        state.activeStepIndex += 1;
        renderExerciseViewer();
      } else {
        stopExercisePlayback();
      }
    }, 2800);
  }

  function renderExerciseViewer() {
    const emptyEl = document.getElementById("ex-viewer-empty");
    const viewerEl = document.getElementById("ex-viewer");
    if (!emptyEl || !viewerEl) return;

    const ex = getActiveExercise();
    if (!ex) {
      clearAlgebraAnimations();
      emptyEl.hidden = false;
      viewerEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    viewerEl.hidden = false;

    const coursesById = getCourseMap();
    const course = coursesById[ex.cursoId];
    const careerId = course?.career_id || "matematica";
    const catKey = EX_CATEGORY_LABELS[ex.categoria] ? ex.categoria : "calculo";
    const catLabel = EX_CATEGORY_LABELS[catKey] || ex.categoria || "General";
    const guideLabel = ex.guia || "Sin guía";

    document.getElementById("ex-header-badges").innerHTML = `
      <span class="career-badge badge-${escapeHtml(careerId)}">${escapeHtml(course?.name || ex.cursoId)}</span>
      <span class="tag-chip cat-${escapeHtml(catKey)}">${escapeHtml(catLabel)}</span>
      <span class="guide-badge" id="ex-player-guide">${escapeHtml(guideLabel)}</span>
    `;
    document.getElementById("ex-viewer-tema").textContent = ex.tema || "";
    document.getElementById("ex-viewer-enunciado").textContent = ex.enunciado || "";

    const steps = Array.isArray(ex.pasos) ? ex.pasos : [];
    const safeIdx = Math.min(Math.max(0, state.activeStepIndex), Math.max(0, steps.length - 1));
    state.activeStepIndex = safeIdx;
    const step = steps[safeIdx] || {};

    const finalBadge = document.getElementById("ex-final-badge");
    const finalValue = document.getElementById("ex-final-value");
    finalValue.textContent = ex.respuestaFinal || "—";
    finalBadge.classList.toggle("is-highlighted", steps.length > 0 && safeIdx === steps.length - 1);

    document.getElementById("ex-step-counter").textContent =
      steps.length > 0 ? `Paso ${safeIdx + 1} de ${steps.length}` : "Sin pasos";

    const dotsEl = document.getElementById("ex-step-dots");
    dotsEl.innerHTML = steps
      .map(
        (_, i) => `
          <button
            type="button"
            class="ex-step-dot${i === safeIdx ? " active" : i < safeIdx ? " is-visited" : ""}"
            data-action="jump-step"
            data-step="${i}"
            aria-label="Ir al paso ${i + 1}"
            title="Paso ${i + 1}">
          </button>
        `
      )
      .join("");

    const stepCard = document.getElementById("ex-step-card");
    stepCard.classList.remove("is-animating");
    void stepCard.offsetWidth;
    stepCard.classList.add("is-animating");

    document.getElementById("ex-step-title").textContent = step.titulo || "";
    document.getElementById("ex-step-explanation").textContent = step.explicacion || "";
    renderFormula(document.getElementById("ex-step-formula"), step.formula || "");
    renderExerciseSvg(step.visual || {});

    document.getElementById("ex-btn-prev").disabled = safeIdx <= 0;
    document.getElementById("ex-btn-next").disabled = safeIdx >= steps.length - 1;
    updatePlayButtonUi();
  }

  function selectExercise(id) {
    stopExercisePlayback();
    state.activeExerciseId = id;
    state.activeStepIndex = 0;
    renderExercises();
  }

  // ---------- Knowledge Graph Module ----------
  const GRAPH_W = 900;
  const GRAPH_H = 520;
  const GRAPH_PAD_X = 68;
  const GRAPH_PAD_Y = 48;

  function getFilteredGraphData() {
    const nodes = state.graphNodes.filter((n) =>
      state.graphCareerFilter === "all" ? true : n.career_id === state.graphCareerFilter
    );
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges = state.graphEdges.filter(
      (e) => nodeIds.has(e.source) && nodeIds.has(e.target)
    );
    return { nodes, edges };
  }

  function computeGraphLayout(nodes, edges) {
    if (!nodes.length) return {};

    const sorted = [...nodes].sort((a, b) => {
      const ca = `${a.career_id || ""}|${a.course_id || ""}|${a.id}`;
      const cb = `${b.career_id || ""}|${b.course_id || ""}|${b.id}`;
      return ca.localeCompare(cb);
    });

    const pos = {};
    const vel = {};
    const goldenAngle = 2.39996323;

    sorted.forEach((n, idx) => {
      let cx = GRAPH_W / 2;
      if (state.graphCareerFilter === "all") {
        cx = n.career_id === "horticultura" ? GRAPH_W * 0.34 : GRAPH_W * 0.66;
      }
      const cy = GRAPH_H / 2;
      const angle = idx * goldenAngle;
      const radius = 36 + 34 * Math.sqrt(idx + 1);
      pos[n.id] = {
        x: Math.max(GRAPH_PAD_X, Math.min(GRAPH_W - GRAPH_PAD_X, cx + Math.cos(angle) * radius)),
        y: Math.max(GRAPH_PAD_Y, Math.min(GRAPH_H - GRAPH_PAD_Y, cy + Math.sin(angle) * radius * 0.72)),
      };
      vel[n.id] = { vx: 0, vy: 0 };
    });

    const repStrength = nodes.length > 28 ? 2600 : 3400;
    const idealLen = 105;
    const iterations = 120;

    for (let iter = 0; iter < iterations; iter += 1) {
      const forces = {};
      for (const n of sorted) {
        forces[n.id] = { fx: 0, fy: 0 };
      }

      // Pairwise repulsion
      for (let i = 0; i < sorted.length; i += 1) {
        const a = sorted[i];
        for (let j = i + 1; j < sorted.length; j += 1) {
          const b = sorted[j];
          const dx = pos[a.id].x - pos[b.id].x;
          const dy = pos[a.id].y - pos[b.id].y;
          const distSq = dx * dx + dy * dy;
          const dist = Math.sqrt(distSq) || 0.5;
          const clampedDist = Math.max(dist, 22);
          const f = repStrength / (clampedDist * clampedDist);
          const fx = (dx / dist) * f;
          const fy = (dy / dist) * f;
          forces[a.id].fx += fx;
          forces[a.id].fy += fy;
          forces[b.id].fx -= fx;
          forces[b.id].fy -= fy;
        }
      }

      // Spring attraction along edges
      for (const edge of edges) {
        const p1 = pos[edge.source];
        const p2 = pos[edge.target];
        if (!p1 || !p2) continue;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.5;
        const f = 0.048 * (dist - idealLen);
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        forces[edge.source].fx += fx;
        forces[edge.source].fy += fy;
        forces[edge.target].fx -= fx;
        forces[edge.target].fy -= fy;
      }

      // Gentle gravity toward center / career cluster
      for (const n of sorted) {
        let targetX = GRAPH_W / 2;
        if (state.graphCareerFilter === "all") {
          targetX = n.career_id === "horticultura" ? GRAPH_W * 0.34 : GRAPH_W * 0.66;
        }
        const targetY = GRAPH_H / 2;
        forces[n.id].fx += (targetX - pos[n.id].x) * 0.014;
        forces[n.id].fy += (targetY - pos[n.id].y) * 0.018;
      }

      // Integrate velocity & clamp to canvas bounds
      for (const n of sorted) {
        const v = vel[n.id];
        v.vx = (v.vx + forces[n.id].fx) * 0.8;
        v.vy = (v.vy + forces[n.id].fy) * 0.8;
        const speed = Math.hypot(v.vx, v.vy);
        if (speed > 14) {
          v.vx = (v.vx / speed) * 14;
          v.vy = (v.vy / speed) * 14;
        }
        pos[n.id].x = Math.max(
          GRAPH_PAD_X,
          Math.min(GRAPH_W - GRAPH_PAD_X, pos[n.id].x + v.vx)
        );
        pos[n.id].y = Math.max(
          GRAPH_PAD_Y,
          Math.min(GRAPH_H - GRAPH_PAD_Y, pos[n.id].y + v.vy)
        );
      }
    }

    return pos;
  }

  function getNeighborIds(nodeId, edges) {
    const neighbors = new Set();
    if (!nodeId) return neighbors;
    for (const e of edges) {
      if (e.source === nodeId) neighbors.add(e.target);
      else if (e.target === nodeId) neighbors.add(e.source);
    }
    return neighbors;
  }

  function nodeMatchesSearch(node, query) {
    if (!query) return false;
    const q = query.toLowerCase();
    return (
      String(node.label || "").toLowerCase().includes(q) ||
      String(node.stem || "").toLowerCase().includes(q) ||
      String(node.course_name || "").toLowerCase().includes(q) ||
      String(node.rel_path || "").toLowerCase().includes(q)
    );
  }

  function renderGraphSvg() {
    const svg = document.getElementById("graph-svg");
    const statsEl = document.getElementById("graph-stats");
    if (!svg || !statsEl) return;

    const { nodes, edges } = getFilteredGraphData();
    statsEl.textContent = `${nodes.length} nota${nodes.length === 1 ? "" : "s"} · ${edges.length} conexi${edges.length === 1 ? "ón" : "ones"}`;

    if (nodes.length === 0) {
      svg.innerHTML = `<text x="${GRAPH_W / 2}" y="${GRAPH_H / 2}" text-anchor="middle" fill="#64748b" font-size="14">No hay notas para mostrar con este filtro.</text>`;
      return;
    }

    // Ensure every visible node has coordinates
    const missingCoords = nodes.some((n) => !state.graphLayout[n.id]);
    if (missingCoords) {
      state.graphLayout = computeGraphLayout(nodes, edges);
    }

    const query = state.graphSearch.trim();
    const selectedId =
      state.selectedGraphNodeId && nodes.some((n) => n.id === state.selectedGraphNodeId)
        ? state.selectedGraphNodeId
        : null;
    const neighborIds = getNeighborIds(selectedId, edges);
    const hasSearch = query.length > 0;

    const edgesHtml = edges
      .map((e, idx) => {
        const p1 = state.graphLayout[e.source];
        const p2 = state.graphLayout[e.target];
        if (!p1 || !p2) return "";
        const isIncident =
          selectedId && (e.source === selectedId || e.target === selectedId);
        const cls = [
          "graph-edge",
          isIncident ? "is-highlighted" : selectedId || hasSearch ? "is-dimmed" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `<line class="${cls}" data-edge-idx="${idx}" data-source="${escapeHtml(e.source)}" data-target="${escapeHtml(e.target)}" x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" />`;
      })
      .join("");

    const degreeMap = {};
    for (const e of edges) {
      degreeMap[e.source] = (degreeMap[e.source] || 0) + 1;
      degreeMap[e.target] = (degreeMap[e.target] || 0) + 1;
    }

    const nodesHtml = nodes
      .map((n) => {
        const p = state.graphLayout[n.id];
        if (!p) return "";
        const color = n.career_id === "horticultura" ? "#10b981" : "#3b82f6";
        const isSelected = n.id === selectedId;
        const isNeighbor = neighborIds.has(n.id);
        const isMatch = hasSearch && nodeMatchesSearch(n, query);
        const isDimmed =
          (selectedId && !isSelected && !isNeighbor && !isMatch) ||
          (!selectedId && hasSearch && !isMatch);
        const deg = degreeMap[n.id] || 0;
        const baseR = Math.min(14, 7.5 + deg * 0.9);
        const r = isSelected ? baseR + 3 : isMatch ? baseR + 1.5 : baseR;
        const cls = [
          "graph-node",
          isSelected ? "is-selected" : "",
          isNeighbor ? "is-neighbor" : "",
          isMatch ? "is-search-match" : "",
          isDimmed ? "is-dimmed" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const shortLabel =
          n.label.length > 26 ? `${n.label.slice(0, 24)}...` : n.label;

        return `
          <g class="${cls}" data-node-id="${escapeHtml(n.id)}" transform="translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)})">
            <circle class="graph-node-circle" r="${r.toFixed(1)}" fill="${color}" />
            <text class="graph-node-label" x="0" y="${(r + 14).toFixed(1)}" text-anchor="middle">${escapeHtml(shortLabel)}</text>
          </g>
        `;
      })
      .join("");

    svg.innerHTML = `<g class="graph-edges">${edgesHtml}</g><g class="graph-nodes">${nodesHtml}</g>`;
  }

  function renderGraphInspector() {
    const emptyEl = document.getElementById("graph-inspector-empty");
    const bodyEl = document.getElementById("graph-inspector-body");
    if (!emptyEl || !bodyEl) return;

    const { nodes, edges } = getFilteredGraphData();
    const node = nodes.find((n) => n.id === state.selectedGraphNodeId) || null;
    if (!node) {
      emptyEl.hidden = false;
      bodyEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    bodyEl.hidden = false;

    const career = getCareerMap()[node.career_id];
    const careerBadge = document.getElementById("graph-ins-career");
    careerBadge.className = `career-badge badge-${node.career_id || "matematica"}`;
    careerBadge.textContent = career?.short_name || node.career_id || "Nota";

    document.getElementById("graph-ins-course").textContent =
      node.course_name || "General";
    document.getElementById("graph-ins-title").textContent = node.label || node.stem;
    document.getElementById("graph-ins-path").textContent = node.rel_path;

    const neighborIds = getNeighborIds(node.id, edges);
    const nodeById = {};
    for (const n of nodes) nodeById[n.id] = n;
    const connected = [...neighborIds]
      .map((id) => nodeById[id])
      .filter(Boolean)
      .sort((a, b) => a.label.localeCompare(b.label));

    document.getElementById("graph-ins-links-count").textContent = String(
      connected.length
    );

    const linksEl = document.getElementById("graph-ins-links");
    if (connected.length === 0) {
      linksEl.innerHTML = `<div class="empty-state">Sin conexiones con otras notas visibles.</div>`;
    } else {
      linksEl.innerHTML = connected
        .map(
          (cn) => `
          <button type="button" class="graph-link-btn" data-action="select-graph-node" data-node-id="${escapeHtml(cn.id)}">
            <span>${escapeHtml(cn.label)}</span>
            <span class="mono-tag">${escapeHtml(cn.course_name || "")}</span>
          </button>
        `
        )
        .join("");
    }
  }

  async function loadGraph(recomputeLayout = false) {
    try {
      const graphUrl = state.isStaticMode ? "./static-api/graph.json" : "/api/graph";
      const data = await api(graphUrl);
      state.graphNodes = data.nodes || [];
      state.graphEdges = data.edges || [];
      state.graphLoaded = true;
      if (recomputeLayout || Object.keys(state.graphLayout).length === 0) {
        const { nodes, edges } = getFilteredGraphData();
        state.graphLayout = computeGraphLayout(nodes, edges);
      }
      renderGraphSvg();
      renderGraphInspector();
    } catch (err) {
      showToast(`No se pudo cargar el grafo: ${err.message}`, true);
    }
  }

  function clientToSvgCoords(svg, clientX, clientY) {
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const transformed = pt.matrixTransform(ctm.inverse());
      return { x: transformed.x, y: transformed.y };
    }
    const rect = svg.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / (rect.width || 1)) * GRAPH_W,
      y: ((clientY - rect.top) / (rect.height || 1)) * GRAPH_H,
    };
  }

  // ---------- Event Wiring ----------
  function activateTab(target) {
    const tabBtns = document.querySelectorAll(".tab-btn");
    const panels = document.querySelectorAll(".tab-panel");
    if (target !== "exercises") {
      stopExercisePlayback();
    }
    tabBtns.forEach((b) => {
      const isActive = b.dataset.tab === target;
      b.classList.toggle("active", isActive);
      b.setAttribute("aria-selected", String(isActive));
    });
    panels.forEach((panel) => {
      const match = panel.id === `tab-${target}`;
      panel.classList.toggle("active", match);
      panel.hidden = !match;
    });
    if (target === "graph") {
      loadGraph(!state.graphLoaded);
    }
  }

  function setupTabs() {
    const tabBtns = document.querySelectorAll(".tab-btn");
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        activateTab(btn.dataset.tab);
      });
    });
  }

  function setupTaskEvents() {
    const courseSelect = document.getElementById("task-course");
    courseSelect.addEventListener("change", syncMathDueTimeHint);

    document.getElementById("task-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const course_id = courseSelect.value;
      const title = document.getElementById("task-title").value.trim();
      const type = document.getElementById("task-type").value;
      const priority = document.getElementById("task-priority").value;
      const due_date = document.getElementById("task-due-date").value;
      const due_time = document.getElementById("task-due-time").value || "23:59";
      const notes = document.getElementById("task-notes").value.trim();

      if (!title || !course_id) return;

      try {
        const res = await api("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            action: "add",
            task: {
              course_id,
              title,
              type,
              due_date,
              due_time,
              status: "pendiente",
              priority,
              notes,
            },
          }),
        });
        state.tasks = res.tasks || [];
        document.getElementById("task-title").value = "";
        document.getElementById("task-notes").value = "";
        renderHeaderStats();
        renderTasks();
        showToast("Tarea agregada correctamente.");
      } catch (err) {
        showToast(err.message, true);
      }
    });

    document.getElementById("filter-career").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-career]");
      if (!btn) return;
      state.careerFilter = btn.dataset.career;
      document.querySelectorAll("#filter-career .pill").forEach((p) => {
        p.classList.toggle("active", p === btn);
      });
      renderTasks();
    });

    document.getElementById("filter-status").addEventListener("change", (e) => {
      state.statusFilter = e.target.value;
      renderTasks();
    });

    document.getElementById("tasks-list").addEventListener("click", async (e) => {
      const cycleBtn = e.target.closest('[data-action="cycle-task"]');
      if (cycleBtn) {
        const id = cycleBtn.dataset.id;
        const task = state.tasks.find((t) => t.id === id);
        if (!task) return;
        const nextStatus = STATUS_FLOW[task.status || "pendiente"] || "pendiente";
        try {
          const res = await api("/api/tasks", {
            method: "POST",
            body: JSON.stringify({ action: "update", id, updates: { status: nextStatus } }),
          });
          state.tasks = res.tasks || [];
          renderHeaderStats();
          renderTasks();
        } catch (err) {
          showToast(err.message, true);
        }
        return;
      }

      const delBtn = e.target.closest('[data-action="delete-task"]');
      if (delBtn) {
        const id = delBtn.dataset.id;
        try {
          const res = await api("/api/tasks", {
            method: "POST",
            body: JSON.stringify({ action: "delete", id }),
          });
          state.tasks = res.tasks || [];
          renderHeaderStats();
          renderTasks();
          showToast("Tarea eliminada.");
        } catch (err) {
          showToast(err.message, true);
        }
      }
    });
  }

  function setupScheduleEvents() {
    document.getElementById("study-block-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const day = document.getElementById("sb-day").value;
      const time = document.getElementById("sb-time").value.trim();
      const career_id = document.getElementById("sb-career").value;
      const focus = document.getElementById("sb-focus").value.trim();
      if (!day || !time || !focus) return;

      try {
        const res = await api("/api/study-blocks", {
          method: "POST",
          body: JSON.stringify({
            action: "add",
            block: { day, time, focus, career_id },
          }),
        });
        state.study_blocks = res.study_blocks || [];
        document.getElementById("sb-time").value = "";
        document.getElementById("sb-focus").value = "";
        renderStudyBlocks();
        showToast("Bloque de estudio agregado.");
      } catch (err) {
        showToast(err.message, true);
      }
    });

    document.getElementById("study-blocks-board").addEventListener("click", async (e) => {
      const delBtn = e.target.closest('[data-action="delete-block"]');
      if (!delBtn) return;
      const id = delBtn.dataset.id;
      try {
        const res = await api("/api/study-blocks", {
          method: "POST",
          body: JSON.stringify({ action: "delete", id }),
        });
        state.study_blocks = res.study_blocks || [];
        renderStudyBlocks();
        showToast("Bloque eliminado.");
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  function setupCourseAndModalEvents() {
    document.getElementById("courses-container").addEventListener("click", (e) => {
      const btn = e.target.closest('[data-action="open-course"]');
      if (!btn) return;
      openCourseModal(btn.dataset.id);
    });

    document.getElementById("modal-files-list").addEventListener("click", (e) => {
      const row = e.target.closest('[data-action="open-file"]');
      if (!row) return;
      openFileInReader(row.dataset.relPath, row.dataset.name, row.dataset.ext);
    });

    document.getElementById("modal-files-list").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const row = e.target.closest('[data-action="open-file"]');
        if (!row) return;
        e.preventDefault();
        openFileInReader(row.dataset.relPath, row.dataset.name, row.dataset.ext);
      }
    });

    document.getElementById("modal-reader-back").addEventListener("click", () => {
      if (state.activeCourseId) {
        showModalListView();
      } else {
        closeCourseModal();
      }
    });

    document.getElementById("modal-reader-content").addEventListener("click", (e) => {
      const linkBtn = e.target.closest('[data-action="open-wikilink"]');
      if (!linkBtn) return;
      const targetPath = linkBtn.dataset.targetPath;
      if (!targetPath) return;
      openNoteInModal(
        targetPath,
        linkBtn.dataset.targetLabel || targetPath.split("/").pop(),
        linkBtn.dataset.targetCareer || "",
        linkBtn.dataset.targetCourse || ""
      );
    });

    document.getElementById("modal-close-btn").addEventListener("click", closeCourseModal);

    document.getElementById("course-modal").addEventListener("click", (e) => {
      if (e.target.id === "course-modal") {
        closeCourseModal();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const modal = document.getElementById("course-modal");
        if (modal && !modal.hidden) closeCourseModal();
      }
    });

    document.getElementById("create-doc-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const course_id = document.getElementById("doc-course-id").value;
      const template = document.getElementById("doc-template").value;
      const title = document.getElementById("doc-title").value.trim();
      if (!course_id || !title) return;

      try {
        const res = await api("/api/create-doc", {
          method: "POST",
          body: JSON.stringify({ course_id, template, title }),
        });
        document.getElementById("doc-title").value = "";
        showToast(`Documento creado: ${res.name}`);
        await refreshCourseFiles(course_id);
        await loadData();
        if (state.graphLoaded) {
          loadGraph(true);
        }
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  function setupGraphEvents() {
    const careerGroup = document.getElementById("graph-filter-career");
    if (careerGroup) {
      careerGroup.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-career]");
        if (!btn) return;
        state.graphCareerFilter = btn.dataset.career;
        careerGroup.querySelectorAll(".pill").forEach((p) => {
          p.classList.toggle("active", p === btn);
        });
        const { nodes, edges } = getFilteredGraphData();
        state.graphLayout = computeGraphLayout(nodes, edges);
        if (
          state.selectedGraphNodeId &&
          !nodes.some((n) => n.id === state.selectedGraphNodeId)
        ) {
          state.selectedGraphNodeId = null;
        }
        renderGraphSvg();
        renderGraphInspector();
      });
    }

    const searchInput = document.getElementById("graph-search");
    if (searchInput) {
      searchInput.addEventListener("input", (e) => {
        state.graphSearch = e.target.value;
        renderGraphSvg();
      });
    }

    const svg = document.getElementById("graph-svg");
    if (svg) {
      let dragState = null;

      svg.addEventListener("pointerdown", (e) => {
        const nodeEl = e.target.closest(".graph-node");
        if (!nodeEl) {
          if (state.selectedGraphNodeId !== null) {
            state.selectedGraphNodeId = null;
            renderGraphSvg();
            renderGraphInspector();
          }
          return;
        }
        const nodeId = nodeEl.dataset.nodeId;
        if (!nodeId) return;
        dragState = {
          id: nodeId,
          nodeEl,
          startClientX: e.clientX,
          startClientY: e.clientY,
          moved: false,
          pointerId: e.pointerId,
        };
        if (typeof svg.setPointerCapture === "function") {
          try {
            svg.setPointerCapture(e.pointerId);
          } catch (_err) {
            // Ignore capture errors on synthetic events
          }
        }
      });

      svg.addEventListener("pointermove", (e) => {
        if (!dragState) return;
        if (!dragState.moved) {
          const dist = Math.hypot(
            e.clientX - dragState.startClientX,
            e.clientY - dragState.startClientY
          );
          if (dist <= 4) return;
          dragState.moved = true;
        }
        const pt = clientToSvgCoords(svg, e.clientX, e.clientY);
        const x = Math.max(24, Math.min(GRAPH_W - 24, pt.x));
        const y = Math.max(24, Math.min(GRAPH_H - 24, pt.y));
        state.graphLayout[dragState.id] = { x, y };
        dragState.nodeEl.setAttribute(
          "transform",
          `translate(${x.toFixed(1)}, ${y.toFixed(1)})`
        );
        svg.querySelectorAll(".graph-edge").forEach((lineEl) => {
          if (lineEl.dataset.source === dragState.id) {
            lineEl.setAttribute("x1", x.toFixed(1));
            lineEl.setAttribute("y1", y.toFixed(1));
          }
          if (lineEl.dataset.target === dragState.id) {
            lineEl.setAttribute("x2", x.toFixed(1));
            lineEl.setAttribute("y2", y.toFixed(1));
          }
        });
      });

      const endDrag = (e) => {
        if (!dragState) return;
        const wasMoved = dragState.moved;
        const nodeId = dragState.id;
        if (typeof svg.releasePointerCapture === "function") {
          try {
            svg.releasePointerCapture(e.pointerId);
          } catch (_err) {
            // Ignore if not captured
          }
        }
        dragState = null;
        if (!wasMoved) {
          state.selectedGraphNodeId = nodeId;
          renderGraphSvg();
          renderGraphInspector();
        }
      };

      svg.addEventListener("pointerup", endDrag);
      svg.addEventListener("pointercancel", endDrag);
    }

    const openBtn = document.getElementById("graph-open-note-btn");
    if (openBtn) {
      openBtn.addEventListener("click", () => {
        const node = state.graphNodes.find((n) => n.id === state.selectedGraphNodeId);
        if (!node) return;
        openNoteInModal(node.rel_path, node.label, node.career_id, node.course_name);
      });
    }

    const insLinks = document.getElementById("graph-ins-links");
    if (insLinks) {
      insLinks.addEventListener("click", (e) => {
        const btn = e.target.closest('[data-action="select-graph-node"]');
        if (!btn) return;
        const nodeId = btn.dataset.nodeId;
        if (!nodeId) return;
        state.selectedGraphNodeId = nodeId;
        renderGraphSvg();
        renderGraphInspector();
      });
    }
  }

  function setupGradeEvents() {
    document.getElementById("grade-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const course_id = document.getElementById("grade-course").value;
      const title = document.getElementById("grade-title").value.trim();
      const weight = Number(document.getElementById("grade-weight").value);
      const max_score = Number(document.getElementById("grade-max").value) || 100;
      const score = Number(document.getElementById("grade-score").value);

      if (!course_id || !title || Number.isNaN(weight) || Number.isNaN(score)) return;

      try {
        const res = await api("/api/grades", {
          method: "POST",
          body: JSON.stringify({
            action: "add",
            grade: { course_id, title, weight, score, max_score },
          }),
        });
        state.grades = res.grades || [];
        document.getElementById("grade-title").value = "";
        document.getElementById("grade-weight").value = "";
        document.getElementById("grade-score").value = "";
        renderGrades();
        showToast("Evaluación guardada.");
      } catch (err) {
        showToast(err.message, true);
      }
    });

    const gradesList = document.getElementById("grades-list");

    gradesList.addEventListener("change", async (e) => {
      const input = e.target.closest('[data-action="update-grade-score"]');
      if (!input) return;
      const id = input.dataset.id;
      const score = Number(input.value);
      if (Number.isNaN(score) || score < 0) return;

      try {
        const res = await api("/api/grades", {
          method: "POST",
          body: JSON.stringify({ action: "update", id, updates: { score } }),
        });
        state.grades = res.grades || [];
        renderGrades();
        showToast("Nota actualizada.");
      } catch (err) {
        showToast(err.message, true);
      }
    });

    gradesList.addEventListener("click", async (e) => {
      const delBtn = e.target.closest('[data-action="delete-grade"]');
      if (!delBtn) return;
      const id = delBtn.dataset.id;
      try {
        const res = await api("/api/grades", {
          method: "POST",
          body: JSON.stringify({ action: "delete", id }),
        });
        state.grades = res.grades || [];
        renderGrades();
        showToast("Evaluación eliminada.");
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  function setupExerciseEvents() {
    document.getElementById("ex-filter-course").addEventListener("change", (e) => {
      state.exCourseFilter = e.target.value;
      renderExercisesList();
    });

    const exGuideFilter = document.getElementById("ex-filter-guide");
    if (exGuideFilter) {
      exGuideFilter.addEventListener("change", (e) => {
        state.exFilterGuide = e.target.value;
        renderExercisesList();
      });
    }

    document.getElementById("ex-filter-category").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-category]");
      if (!btn) return;
      state.exCategoryFilter = btn.dataset.category;
      document.querySelectorAll("#ex-filter-category .pill").forEach((p) => {
        p.classList.toggle("active", p === btn);
      });
      renderExercisesList();
    });

    const listEl = document.getElementById("exercises-list");
    listEl.addEventListener("click", async (e) => {
      const delBtn = e.target.closest('[data-action="delete-exercise"]');
      if (delBtn) {
        e.stopPropagation();
        const id = delBtn.dataset.id;
        try {
          if (state.activeExerciseId === id) {
            stopExercisePlayback();
          }
          const res = await api("/api/exercises", {
            method: "POST",
            body: JSON.stringify({ action: "delete", id }),
          });
          state.exercises = res.exercises || [];
          populateExerciseGuideFilter();
          if (state.activeExerciseId === id) {
            state.activeExerciseId = state.exercises[0]?.id || null;
            state.activeStepIndex = 0;
          }
          renderExercises();
          showToast("Ejercicio eliminado.");
        } catch (err) {
          showToast(err.message, true);
        }
        return;
      }

      const item = e.target.closest('[data-action="select-exercise"]');
      if (item) {
        selectExercise(item.dataset.id);
      }
    });

    listEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const item = e.target.closest('[data-action="select-exercise"]');
        if (item && !e.target.closest('[data-action="delete-exercise"]')) {
          e.preventDefault();
          selectExercise(item.dataset.id);
        }
      }
    });

    document.getElementById("ex-step-dots").addEventListener("click", (e) => {
      const dot = e.target.closest('[data-action="jump-step"]');
      if (!dot) return;
      stopExercisePlayback();
      state.activeStepIndex = Number(dot.dataset.step) || 0;
      renderExerciseViewer();
    });

    document.getElementById("ex-btn-prev").addEventListener("click", () => {
      stopExercisePlayback();
      if (state.activeStepIndex > 0) {
        state.activeStepIndex -= 1;
        renderExerciseViewer();
      }
    });

    document.getElementById("ex-btn-next").addEventListener("click", () => {
      stopExercisePlayback();
      const ex = getActiveExercise();
      const maxIdx = Math.max(0, (ex?.pasos?.length || 1) - 1);
      if (state.activeStepIndex < maxIdx) {
        state.activeStepIndex += 1;
        renderExerciseViewer();
      }
    });

    document.getElementById("ex-btn-play").addEventListener("click", () => {
      if (state.exPlaying) {
        stopExercisePlayback();
      } else {
        startExercisePlayback();
      }
    });

    document.getElementById("ex-btn-restart").addEventListener("click", () => {
      stopExercisePlayback();
      state.activeStepIndex = 0;
      renderExerciseViewer();
    });
  }

  // ---------- Init ----------
  document.addEventListener("DOMContentLoaded", async () => {
    setupTabs();
    setupTaskEvents();
    setupScheduleEvents();
    setupCourseAndModalEvents();
    setupGradeEvents();
    setupExerciseEvents();
    setupGraphEvents();
    await loadData();
    await initLiveSync();
  });
})();
