/**
 * SmartReturn AI — script.js
 * Decision Engine + CSV Integration + UI Logic
 * ============================================
 */

"use strict";

/* ============================================================
   1.  STATE
   ============================================================ */
const State = {
  csvData: {},           // { "PROD0169": { category, purchaseDate, returnStatus } }
  csvLoaded: false,
  checksRun: 0,
  history: [],           // array of last 8 results
};

/* ============================================================
   2.  DOM REFS
   ============================================================ */
const $ = id => document.getElementById(id);

const DOM = {
  form:            $('returnForm'),
  productId:       $('productId'),
  purchaseDate:    $('purchaseDate'),
  category:        $('category'),
  condition:       $('condition'),
  tagPresent:      $('tagPresent'),
  invoiceAvailable:$('invoiceAvailable'),

  csvInput:        $('csvInput'),
  uploadZone:      $('uploadZone'),
  csvDot:          $('csvDot'),
  csvStatusText:   $('csvStatusText'),
  csvBadge:        $('csvBadge'),

  statTotal:       $('statTotal'),
  statChecked:     $('statChecked'),
  statCategories:  $('statCategories'),
  statSource:      $('statSource'),

  resultPlaceholder: $('resultPlaceholder'),
  loaderCard:        $('loaderCard'),
  resultCard:        $('resultCard'),
  resultVerdict:     $('resultVerdict'),
  resultMeta:        $('resultMeta'),
  resultReason:      $('resultReason'),
  resultDetails:     $('resultDetails'),
  resultFooter:      $('resultFooter'),

  historyPanel:    $('historyPanel'),
  historyList:     $('historyList'),
  historyClear:    $('historyClear'),

  submitBtn:       $('submitBtn'),
  themeToggle:     $('themeToggle'),
  footerRecords:   $('footerRecords'),
};

/* ============================================================
   3.  CATEGORY RULES
   ============================================================ */
const RULES = {
  "Clothing": {
    label: "Clothing & Fashion",
    window: 7,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Request made ${days} days after purchase.`);
      if (tag === "No")        return reject("Tag must be present for clothing returns.");
      if (condition === "Damaged") return manual("Damaged clothing requires manual inspection.");
      if (condition === "Used")    return manual("Used condition clothing sent for manual review.");
      return accept("Item is within return window and meets all policy requirements.");
    }
  },
  "Electronics": {
    label: "Electronics",
    window: 3,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Request made ${days} days after purchase.`);
      if (condition === "Damaged") return reject("Damaged electronics cannot be returned — policy violation.");
      if (invoice === "No") return manual("Invoice missing for electronics return — manual verification required.");
      return accept("Electronics return approved within policy window with valid invoice.");
    }
  },
  "Footwear": {
    label: "Footwear",
    window: 7,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Request made ${days} days after purchase.`);
      if (tag === "No")        return reject("Original box/tag required for footwear returns.");
      if (condition !== "New") return reject("Footwear must be unused (new condition) to be eligible for return.");
      return accept("Footwear return approved — unused and within return window.");
    }
  },
  "Accessories": {
    label: "Accessories",
    window: 10,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Request made ${days} days after purchase.`);
      if (condition === "Damaged") return reject("Damaged accessories are not eligible for return.");
      return accept("Accessory return accepted — within 10-day window and not damaged.");
    }
  },
  "Home Appliances": {
    label: "Home & Kitchen",
    window: 5,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Request made ${days} days after purchase.`);
      if (condition === "Used")    return reject("Home & Kitchen items cannot be returned once used.");
      if (condition === "Damaged") return manual("Damaged appliance requires quality inspection before decision.");
      return accept("Home appliance return accepted within 5-day policy window.");
    }
  },
  "Beauty": {
    label: "Beauty & Personal Care",
    window: 2,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Only ${this.window}-day window for beauty products.`);
      if (condition !== "New" || tag === "No") return reject("Beauty products must be unopened/sealed to be eligible.");
      return accept("Sealed beauty product returned within 2-day policy window.");
    }
  },
  "Books": {
    label: "Books",
    window: 10,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Request made ${days} days after purchase.`);
      if (condition === "Damaged") return reject("Written-in or damaged books are not eligible for return.");
      if (condition === "Used")    return manual("Used books sent for condition assessment.");
      return accept("Book return accepted — within 10-day window and in acceptable condition.");
    }
  },
  "Toys": {
    label: "Toys",
    window: 7,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired (${this.window} days). Request made ${days} days after purchase.`);
      if (condition === "Damaged") return reject("Broken/damaged toys are not eligible for return.");
      return accept("Toy return accepted — within window and not broken.");
    }
  },
  "Furniture": {
    label: "Furniture",
    window: null,
    evaluate(days, condition, tag, invoice) {
      return manual("Furniture returns always require manual review by our logistics team.");
    }
  },
  "Groceries": {
    label: "Groceries",
    window: 1,
    evaluate(days, condition, tag, invoice) {
      if (days > this.window) return reject(`Return window expired. Groceries have a ${this.window}-day return window only.`);
      if (condition !== "New" || tag === "No") return reject("Opened grocery items cannot be returned.");
      return accept("Grocery return accepted — unopened and within same-day window.");
    }
  }
};

/* ── Decision helpers ── */
function accept(reason) { return { status: "accepted", reason }; }
function reject(reason) { return { status: "rejected", reason }; }
function manual(reason) { return { status: "review",   reason }; }

/* ============================================================
   4.  CSV PARSING
   ============================================================ */

/**
 * Parse CSV text and build lookup map by Product_ID.
 * Normalises category names to match RULES keys.
 */
function parseCSV(text) {
  const result = Papa.parse(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: h => h.trim(),
  });

  const map = {};
  let categories = new Set();

  result.data.forEach(row => {
    const pid = (row.Product_ID || "").trim().toUpperCase();
    if (!pid) return;

    const rawCat = (row.Product_Category || "").trim();
    categories.add(rawCat);

    map[pid] = {
      category:     rawCat,
      purchaseDate: row.Order_Date || "",
      returnStatus: row.Return_Status || "",
    };
  });

  return { map, categories, count: result.data.length };
}

/**
 * Normalise a raw category string to our RULES key.
 * e.g. "Home Appliances" → "Home Appliances" (already matches)
 *       "Beauty Products" → "Beauty"
 */
function normaliseCategory(raw) {
  if (!raw) return "";
  const lower = raw.toLowerCase();
  const map = {
    "clothing": "Clothing",
    "electronics": "Electronics",
    "footwear": "Footwear",
    "accessories": "Accessories",
    "home appliances": "Home Appliances",
    "home & kitchen": "Home Appliances",
    "home and kitchen": "Home Appliances",
    "beauty": "Beauty",
    "beauty & personal care": "Beauty",
    "beauty products": "Beauty",
    "books": "Books",
    "toys": "Toys",
    "furniture": "Furniture",
    "groceries": "Groceries",
    "grocery": "Groceries",
  };
  for (const [key, val] of Object.entries(map)) {
    if (lower.includes(key)) return val;
  }
  return raw; // fallback
}

/**
 * Parse a date string like "1/14/2022" or "2025-03-16" into a Date object.
 */
function parseDate(str) {
  if (!str) return null;
  // Try MM/DD/YYYY
  const mdy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) return new Date(`${mdy[3]}-${mdy[1].padStart(2,'0')}-${mdy[2].padStart(2,'0')}`);
  // Try YYYY-MM-DD
  const iso = str.match(/^\d{4}-\d{2}-\d{2}$/);
  if (iso) return new Date(str);
  return new Date(str);
}

/**
 * Format a Date object to YYYY-MM-DD (for input[type=date]).
 */
function toInputDate(dateObj) {
  if (!dateObj || isNaN(dateObj)) return "";
  return dateObj.toISOString().slice(0, 10);
}

/* ============================================================
   5.  CSV UPLOAD UI
   ============================================================ */
function loadCSVFile(file) {
  if (!file || !file.name.endsWith(".csv")) {
    flashError("Please upload a valid .csv file.");
    return;
  }

  const reader = new FileReader();
  reader.onload = e => {
    const { map, categories, count } = parseCSV(e.target.result);
    State.csvData = map;
    State.csvLoaded = true;

    // Update UI
    DOM.csvDot.classList.add("loaded");
    DOM.csvStatusText.textContent = `${count.toLocaleString()} records loaded`;
    DOM.statTotal.textContent = count.toLocaleString();
    DOM.statCategories.textContent = categories.size;
    DOM.statSource.textContent = "CSV";
    DOM.footerRecords.textContent = `${count.toLocaleString()} records indexed`;

    // Update upload zone
    DOM.uploadZone.innerHTML = `
      <div class="upload-icon" style="background:var(--success-bg);color:var(--success)">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="upload-text">
        <span class="upload-primary" style="color:var(--success)">${file.name}</span>
        <span class="upload-secondary">${count.toLocaleString()} rows parsed &mdash; <label for="csvInput" class="upload-link">Replace</label></span>
      </div>
      <input type="file" id="csvInput" accept=".csv" hidden />
    `;

    // Re-bind the new input
    document.getElementById('csvInput').addEventListener('change', e => {
      if (e.target.files[0]) loadCSVFile(e.target.files[0]);
    });
  };
  reader.readAsText(file);
}

/* ============================================================
   6.  PRODUCT ID AUTO-FILL
   ============================================================ */
DOM.productId.addEventListener('input', () => {
  const pid = DOM.productId.value.trim().toUpperCase();
  const record = State.csvData[pid];

  if (record) {
    // Auto-fill date
    const parsed = parseDate(record.purchaseDate);
    if (parsed && !isNaN(parsed)) {
      DOM.purchaseDate.value = toInputDate(parsed);
      DOM.purchaseDate.classList.add('autofilled');
    }
    // Auto-fill category
    const normCat = normaliseCategory(record.category);
    if (normCat && DOM.category.querySelector(`option[value="${normCat}"]`)) {
      DOM.category.value = normCat;
      DOM.category.classList.add('autofilled');
    }
    DOM.csvBadge.style.display = 'block';
  } else {
    DOM.purchaseDate.classList.remove('autofilled');
    DOM.category.classList.remove('autofilled');
    DOM.csvBadge.style.display = 'none';
  }
});

/* ============================================================
   7.  TOGGLE GROUPS
   ============================================================ */
function bindToggleGroup(groupId, hiddenId) {
  const group = document.getElementById(groupId);
  group.querySelectorAll('.toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      group.querySelectorAll('.toggle-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(hiddenId).value = btn.dataset.value;
    });
  });
}

bindToggleGroup('conditionGroup', 'condition');
bindToggleGroup('tagGroup',       'tagPresent');
bindToggleGroup('invoiceGroup',   'invoiceAvailable');

/* ============================================================
   8.  FORM VALIDATION
   ============================================================ */
function clearErrors() {
  ['productIdError','purchaseDateError','categoryError'].forEach(id => {
    const el = $(id); if(el) el.textContent = '';
  });
  ['productId','purchaseDate','category'].forEach(id => {
    const el = $(id); if(el) el.classList.remove('shake');
  });
}

function showFieldError(fieldId, errorId, msg) {
  const el = $(errorId);
  if (el) el.textContent = msg;
  const field = $(fieldId);
  if (field) {
    field.classList.add('shake');
    setTimeout(() => field.classList.remove('shake'), 400);
  }
}

function validateForm() {
  clearErrors();
  let valid = true;

  if (!DOM.productId.value.trim()) {
    showFieldError('productId', 'productIdError', 'Product ID is required.');
    valid = false;
  }
  if (!DOM.purchaseDate.value) {
    showFieldError('purchaseDate', 'purchaseDateError', 'Purchase date is required.');
    valid = false;
  }
  if (!DOM.category.value) {
    showFieldError('category', 'categoryError', 'Please select a category.');
    valid = false;
  }

  return valid;
}

/* ============================================================
   9.  DECISION ENGINE
   ============================================================ */
function runDecision(inputs) {
  const { pid, purchaseDateStr, category, condition, tagPresent, invoiceAvailable } = inputs;

  // Days since purchase
  const purchaseDate = new Date(purchaseDateStr);
  const today = new Date();
  const daysDiff = Math.floor((today - purchaseDate) / (1000 * 60 * 60 * 24));

  // If negative days (future date) → likely bad input
  if (daysDiff < 0) {
    return {
      ...manual("Purchase date is in the future. Please verify the date."),
      days: 0,
    };
  }

  // Is product in CSV?
  const fromCSV = pid.toUpperCase() in State.csvData;

  // Get rule
  const rule = RULES[category];
  if (!rule) {
    return {
      ...manual("Category not recognised — defaulting to manual review."),
      days: daysDiff,
      fromCSV,
      window: null,
    };
  }

  const decision = rule.evaluate(daysDiff, condition, tagPresent, invoiceAvailable);

  return {
    ...decision,
    days: daysDiff,
    fromCSV,
    window: rule.window,
    categoryLabel: rule.label,
  };
}

/* ============================================================
   10.  RESULT RENDER
   ============================================================ */
const VERDICTS = {
  accepted: {
    label: "Return Accepted",
    cls: "verdict-accepted",
    bgCls: "verdict-accepted-bg",
    dotCls: "dot-accepted",
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none">
             <path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
           </svg>`,
  },
  rejected: {
    label: "Return Rejected",
    cls: "verdict-rejected",
    bgCls: "verdict-rejected-bg",
    dotCls: "dot-rejected",
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none">
             <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
           </svg>`,
  },
  review: {
    label: "Manual Review",
    cls: "verdict-review",
    bgCls: "verdict-review-bg",
    dotCls: "dot-review",
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none">
             <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/>
             <path d="M12 8v4M12 16h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
           </svg>`,
  },
};

function renderResult(result, inputs) {
  const v = VERDICTS[result.status];

  // Verdict header
  DOM.resultVerdict.className = `result-verdict ${v.cls}`;
  DOM.resultVerdict.innerHTML = `
    <div class="verdict-icon">${v.icon}</div>
    ${v.label}
  `;
  DOM.resultMeta.textContent = inputs.pid.toUpperCase();

  // Reason box
  DOM.resultReason.className = `result-reason ${v.bgCls}`;
  DOM.resultReason.textContent = result.reason;

  // Detail chips
  const windowText = result.window != null ? `${result.window} days` : "N/A";
  const daysText = `${result.days} day${result.days !== 1 ? 's' : ''}`;

  DOM.resultDetails.innerHTML = `
    <div class="detail-chip">
      <span class="detail-chip-label">Days Since Purchase</span>
      <span class="detail-chip-value">${daysText}</span>
    </div>
    <div class="detail-chip">
      <span class="detail-chip-label">Return Window</span>
      <span class="detail-chip-value">${windowText}</span>
    </div>
    <div class="detail-chip">
      <span class="detail-chip-label">Category</span>
      <span class="detail-chip-value">${result.categoryLabel || inputs.category}</span>
    </div>
    <div class="detail-chip">
      <span class="detail-chip-label">Condition</span>
      <span class="detail-chip-value">${inputs.condition}</span>
    </div>
  `;

  // Footer
  const sourceClass = result.fromCSV ? "source-csv" : "source-manual";
  const sourceLabel = result.fromCSV ? "CSV Match" : "Manual Entry";
  DOM.resultFooter.innerHTML = `
    <span class="footer-source-badge ${sourceClass}">${sourceLabel}</span>
    <span>Decision generated at ${new Date().toLocaleTimeString()}</span>
  `;

  // Show
  DOM.resultCard.style.display = 'block';

  // Confetti on accept
  if (result.status === "accepted" && typeof confetti === "function") {
    confetti({
      particleCount: 80,
      spread: 60,
      origin: { y: 0.55 },
      colors: ['#22c55e','#4ade80','#86efac','#fff'],
    });
  }
}

/* ============================================================
   11.  HISTORY
   ============================================================ */
function addToHistory(pid, status) {
  const v = VERDICTS[status];
  State.history.unshift({ pid: pid.toUpperCase(), status, time: new Date() });
  if (State.history.length > 8) State.history.pop();
  saveHistory();
  renderHistory();
}

function renderHistory() {
  if (State.history.length === 0) {
    DOM.historyPanel.style.display = 'none';
    return;
  }
  DOM.historyPanel.style.display = 'block';
  DOM.historyList.innerHTML = State.history.map(item => {
    const v = VERDICTS[item.status];
    const timeStr = item.time instanceof Date
      ? item.time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';
    return `
      <div class="history-item">
        <div class="history-dot ${v.dotCls}"></div>
        <span class="history-id">${item.pid}</span>
        <span class="history-verdict">${v.label}</span>
        <span class="history-time">${timeStr}</span>
      </div>
    `;
  }).join('');
}

function saveHistory() {
  try {
    localStorage.setItem('sr_history', JSON.stringify(
      State.history.map(h => ({ ...h, time: h.time.toISOString() }))
    ));
  } catch(_) {}
}

function loadHistory() {
  try {
    const raw = localStorage.getItem('sr_history');
    if (!raw) return;
    State.history = JSON.parse(raw).map(h => ({ ...h, time: new Date(h.time) }));
    renderHistory();
  } catch(_) {}
}

DOM.historyClear.addEventListener('click', () => {
  State.history = [];
  saveHistory();
  renderHistory();
});

/* ============================================================
   12.  FORM SUBMIT
   ============================================================ */
DOM.form.addEventListener('submit', e => {
  e.preventDefault();
  if (!validateForm()) return;

  const inputs = {
    pid:              DOM.productId.value.trim(),
    purchaseDateStr:  DOM.purchaseDate.value,
    category:         DOM.category.value,
    condition:        DOM.condition.value,
    tagPresent:       DOM.tagPresent.value,
    invoiceAvailable: DOM.invoiceAvailable.value,
  };

  // Show loader, hide others
  DOM.resultPlaceholder.style.display = 'none';
  DOM.resultCard.style.display = 'none';
  DOM.loaderCard.style.display = 'flex';
  DOM.submitBtn.classList.add('loading');
  DOM.submitBtn.querySelector('.btn-text').textContent = 'Analyzing...';

  const loaderMessages = [
    "Analyzing product data...",
    "Checking return policy...",
    "Running decision engine...",
    "Finalizing result...",
  ];
  let msgIdx = 0;
  const msgInterval = setInterval(() => {
    msgIdx = (msgIdx + 1) % loaderMessages.length;
    DOM.loaderCard.querySelector('.loader-text').textContent = loaderMessages[msgIdx];
  }, 380);

  // Simulate async processing (1.4s)
  setTimeout(() => {
    clearInterval(msgInterval);
    DOM.loaderCard.style.display = 'none';
    DOM.submitBtn.classList.remove('loading');
    DOM.submitBtn.querySelector('.btn-text').textContent = 'Analyze Return';

    const result = runDecision(inputs);
    renderResult(result, inputs);

    // Update stats
    State.checksRun++;
    DOM.statChecked.textContent = State.checksRun;

    addToHistory(inputs.pid, result.status);
  }, 1400);
});

/* ============================================================
   13.  CSV UPLOAD EVENTS
   ============================================================ */
DOM.csvInput.addEventListener('change', e => {
  if (e.target.files[0]) loadCSVFile(e.target.files[0]);
});

DOM.uploadZone.addEventListener('click', () => {
  document.getElementById('csvInput').click();
});

DOM.uploadZone.addEventListener('dragover', e => {
  e.preventDefault();
  DOM.uploadZone.classList.add('drag-over');
});

DOM.uploadZone.addEventListener('dragleave', () => {
  DOM.uploadZone.classList.remove('drag-over');
});

DOM.uploadZone.addEventListener('drop', e => {
  e.preventDefault();
  DOM.uploadZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file) loadCSVFile(file);
});

/* ============================================================
   14.  THEME TOGGLE
   ============================================================ */
DOM.themeToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('sr_theme', next); } catch(_) {}
});

// Load saved theme
try {
  const saved = localStorage.getItem('sr_theme');
  if (saved) document.documentElement.setAttribute('data-theme', saved);
} catch(_) {}

/* ============================================================
   15.  INIT
   ============================================================ */
function flashError(msg) {
  // Simple toast-style error
  const el = document.createElement('div');
  el.style.cssText = `
    position:fixed;bottom:24px;left:50%;transform:translateX(-50%);
    background:var(--danger-bg);color:var(--danger);border:1px solid var(--danger);
    padding:10px 20px;border-radius:8px;font-size:0.85rem;z-index:9999;
    font-family:var(--font-body);animation:fadeUp 0.3s ease both;
  `;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function init() {
  // Load history from localStorage
  loadHistory();

  // Set today's date as default purchase date
  DOM.purchaseDate.value = new Date().toISOString().slice(0, 10);

  // Initial stat source
  DOM.statSource.textContent = "Built-in";

  // Footer
  DOM.footerRecords.textContent = "Upload CSV to enable lookup";

  console.log("%cSmartReturn AI v2.0", "color:#ff8c00;font-weight:bold;font-size:16px");
  console.log("Rules engine loaded for 10 categories.");
}

init();
