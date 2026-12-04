/* UM Auto Survey Filler 1.3.13
 * Works only on the page the user is viewing. Uses native UI events and
 * visible form controls. Forms needing input are left for manual review.
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'umpassSurveyFiller';
  const SCRIPT_VERSION = '1.3.13';
  const RUN_KEY = 'umpassSurveyFillerRun';
  const FIXED_COMMENT = 'None';
  const FIXED_LABORATORY = 'CCE Data Communication Laboratory';
  const COMMENT_CONTEXT = /comment|feedback|suggestion|remark|improv|better support/i;
  const ORGANIZATION_CONTEXT = /\b(?:organi[sz]ations?|affiliations?|student clubs?|student associations?)\b/i;
  const BASE = '/feedback-form/';
  const SITE = 'umpass.umindanao.edu.ph';
  const knownSections = ['survey', 'course-assessment', 'evaluation'];
  const sectionNavLabels = ['Survey', 'Course Assessment', 'Performance Evaluation'];
  const QUICK_CHECK_MS = 150;
  const LIST_SETTLE_MS = 300;
  const SCORE_LABELS = [
    [/\bstrongly\s+agree\b|\bvery\s+satisfied\b|\bexcellent\b|\boutstanding\b|\balways\b|\bextremely\s+(?:likely|satisfied)\b/i, 5],
    [/\bagree\b|\bsatisfied\b|\bvery\s+good\b|\boften\b|\blikely\b/i, 4],
    [/\bneutral\b|\bneither\b|\bfair\b|\bsometimes\b/i, 3],
    [/\bstrongly\s+disagree\b|\bvery\s+dissatisfied\b|\bnever\b/i, 1],
    [/\bdisagree\b|\bdissatisfied\b|\bpoor\b|\brarely\b/i, 2]
  ];

  const text = element => (element?.textContent || '').replace(/\s+/g, ' ').trim();
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
  const isSupported = () => location.hostname === SITE && location.pathname.startsWith(BASE);

  function isVisible(element) {
    if (!element || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const target = element.matches('input[type="radio"]')
      ? element.closest('.v-selection-control, label') || element
      : element;
    const style = getComputedStyle(target);
    return style.display !== 'none' && style.visibility !== 'hidden' && target.getClientRects().length > 0;
  }

  function usable(element) {
    return isVisible(element) && !element.disabled && element.getAttribute('aria-disabled') !== 'true';
  }

  function labelText(element) {
    const label = element.closest('label') || (element.id && document.querySelector(`label[for="${CSS.escape(element.id)}"]`));
    return normalize(label?.textContent || element.closest('.v-selection-control')?.textContent || '');
  }

  function scoreOf(element) {
    const candidates = [element.getAttribute('value'), element.getAttribute('data-value'),
      element.getAttribute('aria-label'), element.getAttribute('title'),
      labelText(element), text(element)];
    for (const raw of candidates) {
      const value = normalize(raw);
      if (!value) continue;
      const numeric = value.match(/^(10|[1-9])(?:\s*$|\s*[-–.:)]\s*|\s+\D)/);
      if (numeric) return Number(numeric[1]);
      for (const [regex, score] of SCORE_LABELS) {
        if (regex.test(value)) return score;
      }
    }
    return null;
  }

  function selected(element) {
    return Boolean(element.checked || element.getAttribute('aria-checked') === 'true' ||
      element.getAttribute('aria-pressed') === 'true' ||
      element.classList.contains('v-btn--active') ||
      element.classList.contains('v-item--active') ||
      element.closest('.v-selection-control--dirty'));
  }

  function ratingScale(scores) {
    const values = scores.filter(score => Number.isInteger(score));
    const found = new Set(values);
    if (values.length === 10 && found.size === 10 &&
        Array.from({ length: 10 }, (_, index) => index + 1).every(score => found.has(score))) return 10;
    if (values.length >= 4 && values.length <= 5 && found.size === values.length &&
        found.has(4) && found.has(5) && values.every(score => score >= 1 && score <= 5)) return 5;
    return null;
  }

  function ratingGroup(elements, container) {
    const options = [...elements].filter(usable).map(element => ({ element, score: scoreOf(element) }));
    // A rating has one control per score. Duplicate scores usually mean a
    // parent container includes several separate questions.
    if (options.some(option => option.score === null)) return null;
    const scale = ratingScale(options.map(option => option.score));
    if (!scale) return null;
    return {
      container, scale, elements: options.map(option => option.element),
      anchor: options[0].element,
      answered: () => options.some(option => selected(option.element)),
      choose(score) {
        const option = options.find(item => item.score === score);
        if (!option) return false;
        if (!selected(option.element)) option.element.click();
        return true;
      }
    };
  }

  function setNativeValue(element, value) {
    const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype
      : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(element, value);
    else element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function collectRatingGroups() {
    const groups = [];
    const seen = new Set();

    // UM-PASS also uses plain role=group containers for ten-point surveys.
    // The complete numeric scale check below rejects unrelated groups.
    const containers = document.querySelectorAll(
      '.rating-options, [role="group"], [role="radiogroup"], .v-radio-group, ' +
      '.v-selection-control-group, .v-btn-toggle, .v-input--radio-group, fieldset'
    );
    // Descendants appear after ancestors in document order. Claim the most
    // specific groups first so an outer fieldset cannot absorb their controls.
    for (const container of [...containers].reverse()) {
      if (!isVisible(container)) continue;
      const controls = [...container.querySelectorAll('button, input[type="radio"], [role="radio"]')]
        .filter(element => !seen.has(element));
      const group = ratingGroup(controls, container);
      if (!group) continue;
      groups.push(group);
      controls.forEach(control => seen.add(control));
    }

    const byName = new Map();
    for (const input of document.querySelectorAll('input[type="radio"][name]')) {
      if (seen.has(input)) continue;
      if (!byName.has(input.name)) byName.set(input.name, []);
      byName.get(input.name).push(input);
    }
    for (const inputs of byName.values()) {
      const group = ratingGroup(inputs, inputs[0].closest('fieldset') || inputs[0].parentElement);
      if (!group) continue;
      groups.push(group);
      inputs.forEach(input => seen.add(input));
    }

    // Standard HTML select elements with a numeric rating scale.
    for (const element of document.querySelectorAll('select:not([disabled])')) {
      if (!isVisible(element)) continue;
      const options = [...element.options]
        .filter(option => !option.disabled)
        .map(option => ({ score: scoreOf(option), value: option.value }));
      const scale = ratingScale(options.map(option => option.score));
      if (!scale) continue;
      groups.push({
        container: element, scale, elements: [element],
        anchor: element,
        answered: () => options.some(option => option.value === element.value && option.score !== null),
        choose(score) {
          const option = options.find(item => item.score === score);
          if (!option) return false;
          if (element.value !== option.value) setNativeValue(element, option.value);
          return true;
        }
      });
    }

    return groups.sort((a, b) => a.anchor === b.anchor ? 0 :
      a.anchor.compareDocumentPosition(b.anchor) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  }

  function alternatingScores(groups) {
    let fiveIndex = 0, tenIndex = 0;
    return groups.map(group => group.scale === 10
      ? (tenIndex++ % 2 === 0 ? 9 : 10)
      : (fiveIndex++ % 2 === 0 ? 5 : 4));
  }

  function yesNoGroups() {
    return [...document.querySelectorAll('.rating-options')].map(container => {
      if (!isVisible(container)) return null;
      const controls = [...container.querySelectorAll('button, input[type="radio"], [role="radio"]')]
        .filter(usable);
      if (controls.length < 3 || controls.length > 4) return null;
      const options = controls.map(element => {
        const label = normalize(element.getAttribute('aria-label') || element.getAttribute('title') ||
          labelText(element) || text(element));
        const answer = /^yes\b/i.test(label) ? 'yes' : /^no\b/i.test(label) ? 'no' :
          /^not\s+sure\b/i.test(label) ? 'not-sure' :
            /^(?:n\s*\/\s*a|not applicable)(?:\b|\s|$|[(:-])/i.test(label) ? 'na' : null;
        return { element, answer };
      });
      const answers = new Set(options.map(option => option.answer));
      if (answers.size !== controls.length || !answers.has('yes') || !answers.has('no') ||
          ![...answers].some(answer => answer === 'not-sure' || answer === 'na') ||
          options.some(option => !option.answer)) return null;
      return {
        elements: options.map(option => option.element),
        desired: isOrganizationQuestion(container) ? (answers.has('na') ? 'na' : 'no') : 'yes',
        answered: () => options.some(option => selected(option.element)),
        selectedAnswer: () => options.find(option => selected(option.element))?.answer || null,
        choose(answer) {
          const option = options.find(item => item.answer === answer);
          if (!option) return false;
          if (!selected(option.element)) option.element.click();
          return true;
        }
      };
    }).filter(Boolean);
  }

  function questionContext(element) {
    const names = [element.getAttribute('aria-label'), element.getAttribute('placeholder'),
      element.getAttribute('name'), element.getAttribute('id')];
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) names.push(text(document.getElementById(id)));
    }
    names.push(labelText(element));
    const block = element.closest(
      'fieldset, [data-question-id], .survey-question, .question-item, .question-card, ' +
      '.form-group, .v-input, .v-field, .question'
    );
    if (block && text(block).length < 450) names.push(text(block));
    const container = element.closest('fieldset, .survey-question, .question-card, .form-group');
    if (container) names.push(text(container.querySelector('legend, label, .question-title, .question-text')));
    return normalize(names.filter(Boolean).join(' ')).slice(0, 600);
  }

  function isOrganizationQuestion(element) {
    const context = questionContext(element);
    const card = element.closest(
      'fieldset, [data-question-id], .survey-question, .question-item, .question-card, .v-card'
    );
    const nearby = card && text(card).length < 450 ? text(card) : '';
    return ORGANIZATION_CONTEXT.test(`${context} ${nearby}`);
  }

  function fieldType(context) {
    if (/\bcampus\b|\bbranch\b/i.test(context)) return 'campus';
    if (/\bvenue\b|\blocation\b|\bbuilding\b|\bfacility\b|\broom\b|\bsite\b|\bwhere\b|\barea\b/i.test(context)) return 'venue';
    if (/\bcollege\b|\bdepartment\b|\bacademic unit\b/i.test(context)) return 'college';
    return null;
  }

  function contextTopic() {
    // Page headings describe the individual survey; avoid blindly using
    // navigation text, which includes unrelated site sections.
    return [...document.querySelectorAll('main h1, main h2, main h3, main h4, .v-main h1, .v-main h2, .v-main h3, .v-main h4, .survey-title, .page-title')]
      .map(element => text(element)).filter(Boolean).slice(0, 18).join(' ').slice(0, 900);
  }

  function isLaboratorySatisfactionForm() {
    return /\blaboratory satisfaction survey\b/i.test(`${document.title} ${contextTopic()}`);
  }

  function choiceKind(label) {
    if (/\bCCE\b|College of Computing Education|Computing Education/i.test(label)) return 'cce';
    if (/\bgym(nasium)?\b|\bsports complex\b|\bsports center\b/i.test(label)) return 'gym';
    if (/\bcomputer (science )?lab(oratory)?\b|\bIT laboratory\b|\blaboratory\b/i.test(label)) return 'lab';
    return null;
  }

  function locationTarget(type, question, choices, config) {
    if (config.locationMode === 'off' || type === 'campus') return null;
    const mode = config.locationMode || 'smart';
    let preferred = null;
    if (type === 'college') preferred = mode === 'cce' ? 'cce' : null;
    else if (mode === 'cce' || mode === 'gym') preferred = mode;
    else {
      const source = `${question} ${contextTopic()}`;
      if (/intramural|sports|athletics|basketball|volleyball|physical education/i.test(source)) preferred = 'gym';
      else if (/laboratory|computer lab|\bCS\s*\d+\b|computing/i.test(source)) preferred = 'lab';
    }
    if (!preferred) return null;
    // Never substitute CCE for a laboratory venue, or guess a campus.
    return choices.find(choice => choiceKind(choice.label) === preferred) || null;
  }

  function collectLocationFields(config) {
    const fields = [];
    const handled = new Set();
    const already = el => el.checked || el.getAttribute('aria-checked') === 'true';

    for (const select of document.querySelectorAll('select:not([disabled])')) {
      if (!usable(select)) continue;
      const context = questionContext(select);
      const type = fieldType(context);
      if (!type) continue;
      const choices = [...select.options].filter(option => option.value !== '' && !option.disabled)
        .map(option => ({ label: text(option), value: option.value }));
      // Rating scale selects are not location fields.
      if (ratingScale([...select.options].map(scoreOf))) continue;
      const target = locationTarget(type, context, choices, config);
      fields.push({
        type, target, elements: [select], hasAnswer: () => select.value !== '',
        choose: () => { setNativeValue(select, target.value); return true; }
      });
    }

    const byName = new Map();
    for (const input of document.querySelectorAll('input[type="radio"][name]')) {
      if (!usable(input)) continue;
      if (!byName.has(input.name)) byName.set(input.name, []);
      byName.get(input.name).push(input);
    }
    for (const radios of byName.values()) {
      if (radios.length < 2) continue;
      if (ratingScale(radios.map(scoreOf))) continue;
      const context = questionContext(radios[0]);
      const type = fieldType(context);
      if (!type) continue;
      const choices = radios.map(input => ({
        input, label: labelText(input) || input.getAttribute('aria-label') || input.value
      }));
      const target = locationTarget(type, context, choices, config);
      fields.push({
        type, target, elements: radios, hasAnswer: () => radios.some(already),
        choose: () => { target.input.click(); return true; }
      });
      radios.forEach(input => handled.add(input));
    }

    // Simple free-text college/venue fields. Only insert a known answer.
    for (const input of document.querySelectorAll('input[type="text"], textarea')) {
      if (!usable(input) || input.readOnly || handled.has(input)) continue;
      const question = questionContext(input);
      if (input instanceof HTMLTextAreaElement && COMMENT_CONTEXT.test(question)) continue;
      const type = fieldType(question);
      if (!type) continue;
      const target = locationTarget(type, question,
        [{ label: 'CCE', value: 'CCE' }, { label: 'Gymnasium', value: 'Gymnasium' }, { label: 'Laboratory', value: 'Laboratory' }], config);
      fields.push({
        type, target, elements: [input], hasAnswer: () => Boolean(input.value.trim()),
        choose: () => { setNativeValue(input, target.value); return true; }
      });
    }
    return fields;
  }

  function commentFields() {
    return [...document.querySelectorAll('textarea:not([readonly]):not([disabled])')]
      .filter(textarea => usable(textarea) && !textarea.id?.endsWith('-sizer') &&
        COMMENT_CONTEXT.test(questionContext(textarea)));
  }

  function organizationFields() {
    return [...document.querySelectorAll('form input:not([type]), form input[type="text"], form textarea, form select')]
      .filter(field => usable(field) && !field.readOnly &&
        field.getAttribute('role') !== 'combobox' && !field.id?.endsWith('-sizer') &&
        isOrganizationField(field));
  }

  function isOrganizationField(field) {
    const names = [field.getAttribute('aria-label'), field.getAttribute('placeholder'),
      field.getAttribute('name'), field.getAttribute('id'), labelText(field)];
    for (const id of (field.getAttribute('aria-labelledby') || '').split(/\s+/)) {
      names.push(text(document.getElementById(id)));
    }
    names.push(text(field.closest('.v-input, .v-field, .form-group')
      ?.querySelector('.v-field-label, label')));
    return ORGANIZATION_CONTEXT.test(normalize(names.filter(Boolean).join(' ')));
  }

  function organizationAnswer(field) {
    if (field instanceof HTMLSelectElement) {
      const option = [...field.options].find(item => !item.disabled &&
        /^(?:n\s*\/\s*a|not applicable)(?:\s|$|[(:-])/i.test(normalize(text(item) || item.value)));
      return option?.value ?? null;
    }
    return 'N/A';
  }

  function fillOrganizations(replaceExisting) {
    let filled = 0, review = 0;
    for (const field of organizationFields()) {
      const answer = organizationAnswer(field);
      if (answer === null) { review++; continue; }
      if (field.value && field.value !== answer && !replaceExisting) { review++; continue; }
      if (field.value !== answer) { setNativeValue(field, answer); filled++; }
    }
    return { filled, review };
  }

  function fillComment(comment) {
    const value = normalize(comment);
    if (!value) return { filled: 0, review: 0 };
    let filled = 0;
    for (const textarea of commentFields()) {
      const limit = textarea.maxLength > 0 ? textarea.maxLength : 350;
      const answer = value.slice(0, limit);
      if (textarea.value === answer) continue;
      setNativeValue(textarea, answer);
      filled++;
    }
    return { filled, review: 0 };
  }

  function listingCounts() {
    const counts = { pending: 0, completed: 0, locked: 0 };
    const main = document.querySelector('.v-main, main') || document;
    const items = main.querySelectorAll('.v-chip__content, .status-chip, [data-status]');
    for (const item of items) {
      const value = normalize(text(item) || item.getAttribute('data-status')).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(counts, value)) counts[value]++;
    }
    return counts;
  }

  function section() {
    const path = location.pathname;
    if (path.startsWith(`${BASE}survey`)) return 'Survey';
    if (path.startsWith(`${BASE}course-assessment`)) return 'Course Delivery';
    if (path.startsWith(`${BASE}evaluation`)) return 'Performance';
    return 'UM-PASS feedback';
  }

  function inspect(config = {}) {
    if (!isSupported()) return { ok: false, supported: false };
    const ratings = collectRatingGroups();
    const choices = yesNoGroups();
    const locations = collectLocationFields(config);
    const path = location.pathname;
    const isList = knownSections.map(name => `${BASE}${name}`)
      .includes(path.replace(/\/$/, ''));
    const counts = isList ? listingCounts() : null;
    return {
      ok: true, supported: true, scriptVersion: SCRIPT_VERSION, section: section(), isList,
      total: ratings.length,
      answered: ratings.filter(group => group.answered()).length,
      unanswered: ratings.filter(group => !group.answered()).length,
      unansweredChoices: choices.filter(group => !group.answered()).length,
      locations: locations.length,
      suggestedLocations: locations.filter(field => field.target && !field.hasAnswer()).length,
      counts, automation: runStatus(),
      pageTitle: document.title
    };
  }

  function fill({ config = {}, overwrite = false, allowListForm = false }) {
    if (!isSupported()) return { ok: false, error: 'Open a UM-PASS feedback form first.' };
    if (!allowListForm && knownSections.map(name => `${BASE}${name}`)
      .includes(location.pathname.replace(/\/$/, ''))) {
      return { ok: true, total: 0, filled: 0, note: 'This is a survey list. Open an available individual answer form.' };
    }

    const groups = collectRatingGroups();
    const plan = alternatingScores(groups);
    let filled = 0, existing = 0, skippedRatings = 0;
    for (let index = 0; index < groups.length; index++) {
      const group = groups[index];
      if (group.answered() && !overwrite) { existing++; continue; }
      if (group.choose(plan[index])) filled++;
      else skippedRatings++;
    }

    let choiceFilled = 0;
    for (const group of yesNoGroups()) {
      const current = group.selectedAnswer();
      if (current !== group.desired && (!current || config.replaceExisting) &&
          group.choose(group.desired)) choiceFilled++;
    }

    const organization = fillOrganizations(config.replaceExisting);
    let locationFilled = 0, locationReview = 0;
    for (const field of collectLocationFields(config)) {
      if (field.hasAnswer()) continue;
      if (field.target) { if (field.choose()) locationFilled++; }
      else locationReview++;
    }
    const comments = fillComment(FIXED_COMMENT);
    const choiceReview = yesNoGroups().filter(group => group.selectedAnswer() !== group.desired).length;
    const labReview = !config.replaceExisting && !isLaboratorySatisfactionForm() &&
      laboratorySelects().some(field =>
        field.selected && field.selected.toLowerCase() !== FIXED_LABORATORY.toLowerCase());
    return {
      ok: true, total: groups.length, filled, existing, skippedRatings,
      locationFilled, locationReview, commentFilled: comments.filled,
      commentReview: comments.review, choiceFilled, choiceReview, labReview,
      organizationFilled: organization.filled, organizationReview: organization.review,
      note: (groups.length || locationFilled)
        ? 'Review all answers and submit manually.'
        : 'No compatible rating questions found. Open an individual answer form.'
    };
  }

  function readRun() {
    try { return JSON.parse(sessionStorage.getItem(RUN_KEY) || 'null'); }
    catch { return null; }
  }

  function writeRun(run) {
    try { sessionStorage.setItem(RUN_KEY, JSON.stringify(run)); return true; }
    catch { return false; }
  }

  function runStatus() {
    const run = readRun();
    if (!run) return null;
    return {
      active: run.active, phase: run.phase, section: knownSections[run.sectionIndex] || null,
      processed: run.processed, skipped: run.skipped || 0,
      lastSkipped: run.lastSkipped || null, message: run.message
    };
  }

  function endRun(run, phase, message) {
    successBaseline = null;
    writeRun({ ...run, active: false, phase, message });
  }

  function listPath(index) { return `${BASE}${knownSections[index]}`; }
  function onList(index) { return location.pathname.replace(/\/$/, '') === listPath(index); }
  let navigationAttempt = null;
  function hardNavigate(path) {
    navigationAttempt = {
      path, at: Date.now(), sourceTitle: document.title,
      sourcePage: document.querySelector('.page-content'), hardReloading: true
    };
    location.assign(path);
    schedule(500);
  }
  function navigateToList(index) {
    const path = listPath(index);
    const backLink = [...document.querySelectorAll('a[href]')].find(link => {
      const href = link.getAttribute('href');
      if (!href || !isVisible(link) || !/\b(?:back|feedback forms)\b/i.test(text(link))) return false;
      try {
        const target = new URL(href, location.href);
        return target.hostname === SITE && target.pathname.replace(/\/$/, '') === path;
      } catch { return false; }
    });
    const navItem = !backLink && [...document.querySelectorAll('.nav-item')]
      .find(item => isVisible(item) &&
        text(item.querySelector('.nav-text')) === sectionNavLabels[index]);
    const control = backLink || navItem;
    if (control) {
      navigationAttempt = {
        path, at: Date.now(), sourceTitle: document.title,
        sourcePage: document.querySelector('.page-content')
      };
      control.click();
      schedule(QUICK_CHECK_MS);
    } else {
      hardNavigate(path);
    }
  }
  function controlLabel(element) {
    return normalize(element.getAttribute('aria-label') || element.getAttribute('title') ||
      element.textContent || element.value);
  }

  function answerEntries() {
    const controls = document.querySelectorAll('a, button, [role="button"], input[type="button"]');
    const answerLabel = /^answer\s+(?:survey|evaluation|course(?: delivery)? (?:assessment|evaluation)|performance evaluation)\b/i;
    return [...controls].filter(element => {
      if (!usable(element) || !answerLabel.test(controlLabel(element))) return false;
      const outerLink = element.closest('a[href]');
      // A button inside an answer link is the same entry, not a second entry.
      return !outerLink || outerLink === element || !answerLabel.test(controlLabel(outerLink));
    })
      .map(element => {
        const link = element.closest('a[href]') || element.closest('a');
        const href = link?.getAttribute('href');
        let url = null;
        try {
          if (href && href !== '#') url = new URL(href, location.href);
        } catch { /* Use the row identifier or label below. */ }
        const row = element.closest('tr, li, .v-card, .v-list-item, .survey-item, .evaluation-item');
        const id = row?.getAttribute('data-id') || row?.id || element.getAttribute('data-id');
        const title = row?.querySelector('.v-card-title, h2, h3, h4, td:first-child, .title');
        const label = normalize(text(title) || text(row))
          .replace(/\b(?:answer survey|answer evaluation|pending|completed|locked|available)\b/gi, '')
          .trim().slice(0, 180);
        const key = url ? `url:${url.href}`
          : id ? `id:${id}` : label ? `label:${label}` : null;
        const opensNewTab = /^(?:_blank|_new)$/i.test(link?.getAttribute('target') || '');
        const sameSiteUrl = url?.protocol === 'https:' && url.hostname === SITE &&
          url.pathname.startsWith(BASE) ? url.href : null;
        return { element, key, label, sameSiteUrl, opensNewTab };
      });
  }

  function visibleDialog() {
    return [...document.querySelectorAll('dialog[open], [role="dialog"], .v-dialog, .modal, .v-overlay--active')]
      .find(isVisible) || null;
  }

  function actionButton(scope, pattern) {
    const controls = [...scope.querySelectorAll('button, input[type="submit"], [role="button"]')]
      .filter(element => usable(element) && pattern.test(controlLabel(element).replace(/[→›]+$/, '').trim()));
    return controls.length === 1 ? controls[0] : null;
  }

  function successNotices() {
    return [...document.querySelectorAll('[role="alert"], .v-snackbar, .v-alert, .toast, .alert-success, .Vue-Toastification__toast--success')]
      .filter(element => isVisible(element) &&
        /\bsubmitt?ed\b|\bsubmission\b|\b(?:answers?|responses?|feedback|survey|assessment|evaluation|rating)\b.{0,30}\b(?:sent|recorded)\b|thank you for (?:your )?(?:feedback|responses?)/i.test(text(element)));
  }
  let successBaseline = null;
  function freshSuccessNotice(run) {
    if (successBaseline) return successNotices().some(element =>
      !successBaseline.has(element) || successBaseline.get(element) !== text(element));
    return (location.href !== run.submitUrl || document.title !== run.submitTitle) &&
      successNotices().length > 0;
  }

  function laboratorySelects() {
    return [...document.querySelectorAll('.v-select')].filter(isVisible).map(container => {
      const label = text(container.querySelector('.v-field-label, label'));
      if (!/\blaboratory\b/i.test(label)) return null;
      const input = container.querySelector('input[role="combobox"]');
      const selected = normalize(text(container.querySelector('.v-select__selection-text')) || input?.value);
      return { input, selected };
    }).filter(Boolean);
  }

  function matchingLaboratoryOption(input, preference) {
    const menu = document.getElementById(input?.getAttribute('aria-controls'));
    if (!menu || !isVisible(menu)) return null;
    const choices = [...menu.querySelectorAll('[role="option"], .v-list-item')].filter(usable);
    return choices.find(choice => normalize(text(choice.querySelector('.v-list-item-title')) || text(choice))
      .toLowerCase() === normalize(preference).toLowerCase()) || null;
  }

  let manualLabSelecting = false;
  function enforceLaboratoryOutsideRun(config = {}) {
    if (manualLabSelecting || readRun()?.active) return false;
    const laboratory = laboratorySelects().find(field =>
      field.selected.toLowerCase() !== FIXED_LABORATORY.toLowerCase());
    if (!laboratory?.input) return false;
    if (laboratory.selected && !config.replaceExisting && !isLaboratorySatisfactionForm()) return false;
    manualLabSelecting = true;
    laboratory.input.click();
    const startedAt = Date.now();
    function choose() {
      if (readRun()?.active) { manualLabSelecting = false; return; }
      const current = laboratorySelects().find(field =>
        field.selected.toLowerCase() !== FIXED_LABORATORY.toLowerCase());
      if (!current) { manualLabSelecting = false; return; }
      const option = matchingLaboratoryOption(current.input, FIXED_LABORATORY);
      if (option) {
        option.click();
        manualLabSelecting = false;
      } else if (Date.now() - startedAt < 5000) setTimeout(choose, 400);
      else manualLabSelecting = false;
    }
    setTimeout(choose, 400);
    return true;
  }

  function missingRequiredFields() {
    return [...document.querySelectorAll(
      'form input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), form textarea, form select'
    )].filter(element => {
      if (!usable(element) || element.readOnly) return false;
      const labelledBy = (element.getAttribute('aria-labelledby') || '').split(/\s+/)
        .map(id => text(document.getElementById(id))).filter(Boolean).join(' ');
      const label = labelledBy || labelText(element);
      return (element.required || element.getAttribute('aria-required') === 'true' || /\*\s*$/.test(label)) &&
        !normalize(element.value);
    });
  }

  function formCoverageIssue(config = {}) {
    const ratings = collectRatingGroups();
    const choices = yesNoGroups();
    const locations = collectLocationFields(config);
    const known = new Set([
      ...ratings.flatMap(group => group.elements),
      ...choices.flatMap(group => group.elements),
      ...locations.flatMap(field => field.elements),
      ...commentFields(), ...organizationFields(),
      ...laboratorySelects().map(field => field.input).filter(Boolean)
    ]);
    const unknownRadio = [...document.querySelectorAll('input[type="radio"], [role="radio"]')]
      .some(element => usable(element) && !known.has(element));
    if (unknownRadio) return 'The form has an unrecognized choice question.';
    const unknownGroup = [...document.querySelectorAll(
      '.rating-options, [role="radiogroup"], .v-radio-group, .v-selection-control-group, .v-btn-toggle, [role="group"]'
    )].some(container => {
      if (!isVisible(container)) return false;
      const controls = [...container.querySelectorAll('button, input[type="radio"], [role="radio"]')]
        .filter(usable);
      return controls.length >= 3 && controls.some(control => !known.has(control));
    });
    if (unknownGroup) return 'The form has an unrecognized rating or choice group.';
    const unknownField = [...document.querySelectorAll(
      'form input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), form textarea, form select'
    )].some(element => usable(element) && !element.readOnly && !known.has(element));
    if (unknownField) return 'The form has an unrecognized input or dropdown question.';

    const identity = `${document.title} ${contextTopic()}`;
    let expected = null;
    if (/\bexit survey\b/i.test(identity)) expected = [24, 14];
    else if (/\blaboratory satisfaction survey\b/i.test(identity)) expected = [18, 0];
    else if (/\b(?:undergraduate|law)\b/i.test(identity) && /\bcourse delivery\b/i.test(identity))
      expected = [37, 0];
    else if (/\b(?:undergraduate|law)\b/i.test(identity) && /\bperformance evaluation\b/i.test(identity))
      expected = [25, 0];
    if (expected && (ratings.length !== expected[0] || choices.length !== expected[1])) {
      return `This known form has ${ratings.length} ratings and ${choices.length} choices; its expected layout was not found.`;
    }
    return null;
  }

  function advanceSection(run) {
    run.sectionIndex++;
    run.currentKey = null;
    run.currentLabel = null;
    run.visited = [];
    run.phase = 'scan';
    run.phaseAt = Date.now();
    if (run.sectionIndex >= knownSections.length) {
      const skipped = run.skipped || 0;
      endRun(run, 'done', skipped
        ? `Scan finished: ${run.processed} submitted; ${skipped} need manual review. Last issue: ${run.lastSkipped?.reason || 'Unknown form issue'}`
        : `Finished ${run.processed} form${run.processed === 1 ? '' : 's'} across all three sections.`);
      return;
    }
    run.message = `Scanning ${knownSections[run.sectionIndex]}…`;
    writeRun(run);
    navigateToList(run.sectionIndex);
  }

  function markComplete(run) {
    successBaseline = null;
    run.visited.push(run.currentKey);
    run.processed++;
    if (run.initialForm) {
      run.initialSectionIndex = run.sectionIndex;
      run.initialKey = run.currentKey;
      run.initialForm = false;
      run.sectionIndex = 0;
      run.visited = [];
    }
    run.currentKey = null;
    run.currentLabel = null;
    run.phase = 'scan';
    run.phaseAt = Date.now();
    run.message = `${run.processed} form${run.processed === 1 ? '' : 's'} submitted. Scanning for more…`;
    writeRun(run);
    if (!onList(run.sectionIndex)) navigateToList(run.sectionIndex);
    else schedule(QUICK_CHECK_MS);
  }

  function skipEntry(run, reason) {
    if (!run.currentKey) { endRun(run, 'error', reason); return; }
    run.lastSkipped = {
      section: knownSections[run.sectionIndex],
      form: run.currentLabel || document.title,
      reason
    };
    run.visited.push(run.currentKey);
    run.skipped = (run.skipped || 0) + 1;
    if (run.initialForm) {
      run.initialSectionIndex = run.sectionIndex;
      run.initialKey = run.currentKey;
      run.initialForm = false;
      run.sectionIndex = 0;
      run.visited = [];
    }
    run.currentKey = null;
    run.currentLabel = null;
    run.phase = 'scan';
    run.phaseAt = Date.now();
    run.message = `Skipped ${run.skipped} form${run.skipped === 1 ? '' : 's'}: ${reason} Continuing…`;
    writeRun(run);
    if (!onList(run.sectionIndex)) navigateToList(run.sectionIndex);
    else schedule(QUICK_CHECK_MS);
  }

  function runAutomation(config) {
    const run = readRun();
    if (!run?.active || !isSupported()) return;
    if (run.sectionIndex >= knownSections.length) { advanceSection(run); return; }

    if (run.phase === 'scan') {
      if (navigationAttempt?.hardReloading &&
          (!onList(run.sectionIndex) ||
           document.title === navigationAttempt.sourceTitle &&
           document.querySelector('.page-content') === navigationAttempt.sourcePage)) {
        if (Date.now() - navigationAttempt.at > 10000) {
          endRun(run, 'error', 'UM-PASS did not finish changing pages. Reload the tab and try again.');
          return;
        }
        schedule(500);
        return;
      }
      if (!onList(run.sectionIndex)) {
        if (navigationAttempt?.path === listPath(run.sectionIndex) &&
            Date.now() - navigationAttempt.at < 3000) {
          schedule(QUICK_CHECK_MS);
          return;
        }
        hardNavigate(listPath(run.sectionIndex));
        return;
      }
      if (navigationAttempt?.path === listPath(run.sectionIndex) &&
          document.title === navigationAttempt.sourceTitle &&
          document.querySelector('.page-content') === navigationAttempt.sourcePage) {
        if (Date.now() - navigationAttempt.at < 3000) {
          schedule(QUICK_CHECK_MS);
          return;
        }
        hardNavigate(listPath(run.sectionIndex));
        return;
      }
      navigationAttempt = null;
      if (document.readyState === 'loading' || Date.now() - run.phaseAt < LIST_SETTLE_MS) {
        schedule(QUICK_CHECK_MS); return;
      }
      const entries = answerEntries();
      if (entries.some(entry => !entry.key) || new Set(entries.map(entry => entry.key)).size !== entries.length) {
        endRun(run, 'error', 'Could not uniquely identify the Answer Survey buttons on this listing.');
        return;
      }
      const next = entries.find(entry => !run.visited.includes(entry.key) &&
        !(run.sectionIndex === run.initialSectionIndex && entry.key === run.initialKey));
      if (!next) {
        const counts = entries.length ? null : listingCounts();
        if (!entries.length && counts?.pending) {
          if (Date.now() - run.phaseAt < 6000) {
            schedule(QUICK_CHECK_MS); return;
          }
          endRun(run, 'error', 'Pending entries exist, but no Answer Survey button was found.');
          return;
        }
        if (!entries.length && !counts.completed && !counts.locked &&
            Date.now() - run.phaseAt < 6000) {
          schedule(QUICK_CHECK_MS); return;
        }
        advanceSection(run);
        return;
      }
      run.currentKey = next.key;
      run.currentLabel = next.label || controlLabel(next.element);
      run.phase = 'opening';
      run.phaseAt = Date.now();
      run.message = `Opening an entry in ${knownSections[run.sectionIndex]}…`;
      writeRun(run);
      // Keep a target=_blank answer form in this tab so sessionStorage keeps
      // the run state and the content script can continue to Send Assessment.
      if (next.opensNewTab && next.sameSiteUrl) location.assign(next.sameSiteUrl);
      else next.element.click();
      schedule(QUICK_CHECK_MS);
      return;
    }

    if (run.phase === 'opening') {
      const dialogForm = onList(run.sectionIndex) && visibleDialog() && collectRatingGroups().length;
      const routeForm = !onList(run.sectionIndex) && collectRatingGroups().length;
      if (dialogForm || routeForm) {
        run.phase = 'filling';
        run.phaseAt = Date.now();
        writeRun(run);
        schedule(0);
      } else if (Date.now() - run.phaseAt < 10000) schedule(QUICK_CHECK_MS);
      else skipEntry(run, 'The selected entry did not open a recognized answer form.');
      return;
    }

    if (run.phase === 'filling') {
      const coverageIssue = formCoverageIssue(config);
      if (coverageIssue) { skipEntry(run, coverageIssue); return; }
      const laboratory = laboratorySelects().find(field =>
        field.selected.toLowerCase() !== FIXED_LABORATORY.toLowerCase());
      if (laboratory) {
        if (laboratory.selected && !config.replaceExisting && !isLaboratorySatisfactionForm()) {
          skipEntry(run, 'An existing Laboratory answer differs from the fixed answer. Review it or enable replacement.');
          return;
        }
        if (!laboratory.input) {
          skipEntry(run, 'Could not open the Laboratory dropdown.');
          return;
        }
        run.phase = 'choose-laboratory';
        run.phaseAt = Date.now();
        run.message = 'Choosing CCE Data Communication Laboratory…';
        writeRun(run);
        laboratory.input.click();
        schedule(QUICK_CHECK_MS);
        return;
      }
      const result = fill({ config, allowListForm: onList(run.sectionIndex) });
      if (!result.ok || !result.total) {
        skipEntry(run, 'The answer form has no recognized rating questions.');
        return;
      }
      if (result.locationReview) {
        skipEntry(run, `${result.locationReview} location answer${result.locationReview === 1 ? '' : 's'} need your input.`);
        return;
      }
      if (result.organizationReview) {
        skipEntry(run, `${result.organizationReview} organization answer${result.organizationReview === 1 ? '' : 's'} need your input.`);
        return;
      }
      if (result.choiceReview) {
        if (Date.now() - run.phaseAt < 2000) { schedule(QUICK_CHECK_MS); return; }
        skipEntry(run, `${result.choiceReview} choice answer${result.choiceReview === 1 ? '' : 's'} could not be verified.`);
        return;
      }
      if (result.commentReview || result.labReview) {
        skipEntry(run, 'Existing text or Laboratory answers need your review.');
        return;
      }
      run.phase = 'ready-submit';
      run.phaseAt = Date.now();
      run.message = 'Checking answers before sending…';
      writeRun(run);
      schedule(QUICK_CHECK_MS);
      return;
    }

    if (run.phase === 'choose-laboratory') {
      const laboratory = laboratorySelects().find(field =>
        field.selected.toLowerCase() !== FIXED_LABORATORY.toLowerCase());
      const option = laboratory && matchingLaboratoryOption(laboratory.input, FIXED_LABORATORY);
      if (option) {
        run.phase = 'verify-laboratory';
        run.phaseAt = Date.now();
        writeRun(run);
        option.click();
        schedule(QUICK_CHECK_MS);
      } else if (Date.now() - run.phaseAt < 5000) schedule(QUICK_CHECK_MS);
      else skipEntry(run, 'CCE Data Communication Laboratory was not found in the open dropdown.');
      return;
    }

    if (run.phase === 'verify-laboratory') {
      const laboratories = laboratorySelects();
      const selected = laboratories.length > 0 && laboratories.every(field =>
        field.selected.toLowerCase() === FIXED_LABORATORY.toLowerCase());
      if (selected) {
        run.phase = 'filling';
        run.phaseAt = Date.now();
        writeRun(run);
        schedule(QUICK_CHECK_MS);
      } else if (Date.now() - run.phaseAt < 5000) schedule(QUICK_CHECK_MS);
      else skipEntry(run, 'The laboratory selection did not appear in the form.');
      return;
    }

    if (run.phase === 'ready-submit') {
      const coverageIssue = formCoverageIssue(config);
      if (coverageIssue) { skipEntry(run, coverageIssue); return; }
      if (collectRatingGroups().some(group => !group.answered()) ||
          yesNoGroups().some(group => group.selectedAnswer() !== group.desired) ||
          collectLocationFields(config).some(field => !field.hasAnswer()) ||
          commentFields().some(field => field.value !== FIXED_COMMENT) ||
          organizationFields().some(field => field.value !== organizationAnswer(field)) ||
          missingRequiredFields().length ||
          [...document.querySelectorAll('form')].some(form => !form.checkValidity())) {
        if (Date.now() - run.phaseAt < 2000) { schedule(QUICK_CHECK_MS); return; }
        skipEntry(run, 'The form still has unanswered or invalid fields. Review it before submitting.');
        return;
      }
      const scope = onList(run.sectionIndex) ? visibleDialog() : document.querySelector('main, .v-main, form') || document;
      if (!scope) {
        skipEntry(run, 'The answer form is no longer visible.');
        return;
      }
      const button = actionButton(scope, /^(?:send\s+(?:answers?|assessment|evaluation|rating)|submit(?:\s+(?:answers?|survey|assessment|evaluation|rating))?|finish)$/i);
      if (!button) {
        skipEntry(run, 'Could not identify one Send or Submit button.');
        return;
      }
      run.phase = 'await-confirm';
      run.phaseAt = Date.now();
      run.message = 'Sending answers and waiting for confirmation…';
      run.submitUrl = location.href;
      run.submitTitle = document.title;
      successBaseline = new Map(successNotices().map(element => [element, text(element)]));
      writeRun(run);
      button.click();
      schedule(QUICK_CHECK_MS);
      return;
    }

    if (run.phase === 'await-confirm') {
      const dialog = visibleDialog();
      const counts = dialog && text(dialog).match(/answered\s+(\d+)\s+of\s+(\d+)\s+applicable questions/i);
      if (counts && Number(counts[1]) !== Number(counts[2])) {
        endRun(run, 'error', 'The confirmation dialog reports unanswered questions.');
        return;
      }
      const confirm = dialog && actionButton(dialog, /^(?:confirm(?:\s*(?:&|and)\s*submit|\s+submit|\s+(?:assessment|evaluation|submission|rating))?|yes(?:,?\s+(?:submit|send))(?:\s+(?:answers?|assessment|evaluation|rating))?|submit(?:\s+(?:answers?|assessment|evaluation|rating))?|send\s+(?:answers?|assessment|evaluation|rating))$/i);
      if (confirm) {
        run.phase = 'await-result';
        run.phaseAt = Date.now();
        run.message = 'Confirming submission…';
        writeRun(run);
        confirm.click();
        schedule(QUICK_CHECK_MS);
      } else if (freshSuccessNotice(run) || onList(run.sectionIndex) && !answerEntries().some(entry => entry.key === run.currentKey)) {
        run.phase = 'await-result';
        writeRun(run);
        schedule(0);
      } else if (Date.now() - run.phaseAt < 10000) schedule(QUICK_CHECK_MS);
      else endRun(run, 'error', 'No confirmation button appeared after sending.');
      return;
    }

    if (run.phase === 'await-result') {
      if (freshSuccessNotice(run)) { markComplete(run); return; }
      if (onList(run.sectionIndex) && document.readyState !== 'loading' &&
          Date.now() - run.phaseAt > 1200 &&
          !answerEntries().some(entry => entry.key === run.currentKey)) {
        markComplete(run); return;
      }
      if (Date.now() - run.phaseAt < 12000) schedule(QUICK_CHECK_MS);
      else endRun(run, 'error', 'Submission could not be verified. No further forms were opened.');
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type === 'UM_PASS_INSPECT') respond(inspect(message.config));
    if (message?.type === 'UM_PASS_FILL') {
      const result = fill(message);
      result.labPending = enforceLaboratoryOutsideRun(message.config);
      respond(result);
    }
    if (message?.type === 'UM_PASS_START') {
      const formSection = knownSections.findIndex(name =>
        location.pathname.startsWith(`${BASE}${name}/`));
      const startsOnForm = formSection >= 0 && /\/answer(?:\/|$)/.test(location.pathname) &&
        collectRatingGroups().length > 0;
      const run = {
        active: true, phase: startsOnForm ? 'filling' : 'scan',
        sectionIndex: startsOnForm ? formSection : 0,
        currentKey: startsOnForm ? `url:${location.href}` : null,
        currentLabel: startsOnForm ? document.title : null,
        initialForm: startsOnForm,
        visited: [], processed: 0, skipped: 0, phaseAt: Date.now(),
        message: startsOnForm ? 'Filling the open form…' : 'Scanning Survey…'
      };
      const ok = isSupported() && writeRun(run);
      respond({ ok, error: ok ? null : 'Open UM-PASS in this tab before starting.' });
      if (ok) schedule(0);
    }
    if (message?.type === 'UM_PASS_STOP') {
      const run = readRun();
      if (run?.active) endRun(run, 'stopped', 'Stopped by you.');
      respond({ ok: true });
    }
  });

  let timeout;
  let scheduledFor = Infinity;
  function schedule(delay = QUICK_CHECK_MS) {
    const wait = typeof delay === 'number' ? delay : QUICK_CHECK_MS;
    const due = Date.now() + wait;
    if (timeout && due >= scheduledFor) return;
    clearTimeout(timeout);
    scheduledFor = due;
    timeout = setTimeout(() => {
      timeout = null;
      scheduledFor = Infinity;
      chrome.storage.local.get(STORAGE_KEY, result => {
        const config = result[STORAGE_KEY] || {};
        if (readRun()?.active) runAutomation(config);
        else if (config.autoFill) {
          fill({ config, overwrite: false });
          enforceLaboratoryOutsideRun(config);
        }
      });
    }, wait);
  }
  const observer = new MutationObserver(mutations => {
    if (mutations.some(mutation => mutation.type === 'childList' &&
      (mutation.addedNodes.length || mutation.removedNodes.length))) {
      schedule(readRun()?.active ? QUICK_CHECK_MS : 450);
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEY]) schedule();
  });
  window.addEventListener('popstate', schedule);
  window.addEventListener('hashchange', schedule);
  schedule();
})();
