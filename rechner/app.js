(() => {
  'use strict';

  const MAX_NUMBER_DIGITS = 15;
  const OPERATOR_SYMBOLS = {
    '+': '+',
    '-': '−',
    '*': '×',
    '/': '÷',
  };

  const integerFormatter = new Intl.NumberFormat('de-DE', {
    maximumFractionDigits: 0,
  });

  function roundResult(value) {
    if (!Number.isFinite(value)) {
      return { error: 'Ergebnis zu groß' };
    }
    const normalized = Object.is(value, -0) ? 0 : value;
    const rounded = Number(normalized.toPrecision(12));
    return { value: Object.is(rounded, -0) ? 0 : rounded };
  }

  function numberToInputString(value) {
    const abs = Math.abs(value);
    if (abs !== 0 && (abs >= 1e12 || abs < 1e-9)) {
      return value.toExponential(6).replace(/\.?0+e/, 'e');
    }
    return String(value);
  }

  function formatNumberString(input) {
    if (input.includes('e') || input.includes('E')) {
      return input.replace(/^-/, '−').replace('.', ',');
    }

    const isNegative = input.startsWith('-');
    const unsigned = isNegative ? input.slice(1) : input;
    const hasDecimal = unsigned.includes('.');
    const [integerPart, fractionalPart = ''] = unsigned.split('.');

    const formattedInteger = integerFormatter.format(BigInt(integerPart || '0'));
    const sign = isNegative ? '−' : '';

    return hasDecimal
      ? `${sign}${formattedInteger},${fractionalPart}`
      : `${sign}${formattedInteger}`;
  }

  function formatNumber(value) {
    return formatNumberString(numberToInputString(value));
  }

  function normalizeRawExpression(raw) {
    return String(raw)
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/−/g, '-')
      .replace(/,/g, '.');
  }

  function tokenize(raw) {
    const input = normalizeRawExpression(raw);
    const tokens = [];
    let i = 0;

    while (i < input.length) {
      const ch = input[i];

      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }

      if ((ch >= '0' && ch <= '9') || ch === '.') {
        const start = i;
        let hasDot = false;
        let hasDigits = false;

        while (i < input.length) {
          const c = input[i];
          if (c >= '0' && c <= '9') {
            hasDigits = true;
            i += 1;
          } else if (c === '.') {
            if (hasDot) {
              return { error: 'Ungültiger Ausdruck' };
            }
            hasDot = true;
            i += 1;
          } else {
            break;
          }
        }

        if (!hasDigits) {
          return { error: 'Ungültiger Ausdruck' };
        }

        // Wissenschaftliche Notation (z. B. nach Fortsetzen eines großen Ergebnisses: 1.5e+15)
        if (i < input.length && (input[i] === 'e' || input[i] === 'E')) {
          const expStart = i;
          i += 1;
          if (i < input.length && (input[i] === '+' || input[i] === '-')) {
            i += 1;
          }
          const expDigitsStart = i;
          while (i < input.length && input[i] >= '0' && input[i] <= '9') {
            i += 1;
          }
          if (i === expDigitsStart) {
            i = expStart;
            return { error: 'Ungültiger Ausdruck' };
          }
        }

        const rawNum = input.slice(start, i);
        const value = Number(rawNum);
        if (!Number.isFinite(value)) {
          return { error: 'Ergebnis zu groß' };
        }

        tokens.push({ type: 'NUMBER', raw: rawNum, value });
        continue;
      }

      if (OPERATOR_SYMBOLS[ch]) {
        tokens.push({ type: 'OP', value: ch });
        i += 1;
        continue;
      }

      if (ch === '(') {
        tokens.push({ type: 'LPAREN', value: '(' });
        i += 1;
        continue;
      }

      if (ch === ')') {
        tokens.push({ type: 'RPAREN', value: ')' });
        i += 1;
        continue;
      }

      return { error: 'Ungültiger Ausdruck' };
    }

    return { tokens };
  }

  function validateParentheses(tokens) {
    let depth = 0;

    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.type === 'LPAREN') {
        if (tokens[i + 1] && tokens[i + 1].type === 'RPAREN') {
          return { error: 'Leere Klammern' };
        }
        depth += 1;
      } else if (token.type === 'RPAREN') {
        depth -= 1;
        if (depth < 0) {
          return { error: 'Klammer nicht geöffnet' };
        }
      }
    }

    if (depth > 0) {
      return { error: 'Klammer nicht geschlossen' };
    }

    return { ok: true };
  }

  function insertImplicitMultiplication(tokens) {
    const result = [];

    for (let i = 0; i < tokens.length; i += 1) {
      const current = tokens[i];
      const prev = result[result.length - 1];

      if (
        prev &&
        ((prev.type === 'NUMBER' && current.type === 'LPAREN') ||
          (prev.type === 'RPAREN' && current.type === 'LPAREN') ||
          (prev.type === 'RPAREN' && current.type === 'NUMBER'))
      ) {
        result.push({ type: 'OP', value: '*', implicit: true });
      }

      result.push(current);
    }

    return result;
  }

  function evaluateExpression(raw) {
    const lexed = tokenize(raw);
    if (lexed.error) return { error: lexed.error };

    if (lexed.tokens.length === 0) {
      return { value: 0 };
    }

    const parenCheck = validateParentheses(lexed.tokens);
    if (parenCheck.error) return { error: parenCheck.error };

    const tokens = insertImplicitMultiplication(lexed.tokens);
    let pos = 0;

    function peek() {
      return tokens[pos] || null;
    }

    function consume() {
      const tok = tokens[pos];
      pos += 1;
      return tok;
    }

    function checkFinite(value) {
      if (!Number.isFinite(value)) {
        const err = new Error('Overflow');
        err.calcError = 'Ergebnis zu groß';
        throw err;
      }
      return value;
    }

    function parseExpression() {
      let left = parseTerm();

      while (peek() && peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseTerm();
        const combined = op === '+' ? left + right : left - right;
        checkFinite(combined);
        const rounded = roundResult(combined);
        if (rounded.error) {
          const err = new Error(rounded.error);
          err.calcError = rounded.error;
          throw err;
        }
        left = rounded.value;
      }

      return left;
    }

    function parseTerm() {
      let left = parseFactor();

      while (peek() && peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parseFactor();

        if (op === '/') {
          if (right === 0) {
            const err = new Error('Division by zero');
            err.calcError = 'Nicht durch 0 teilbar';
            throw err;
          }
          left = checkFinite(left / right);
        } else {
          left = checkFinite(left * right);
        }
      }

      return left;
    }

    function parseFactor() {
      const tok = peek();
      if (tok && tok.type === 'OP' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const operand = parseFactor();
        return tok.value === '-' ? checkFinite(-operand) : operand;
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) {
        const err = new Error('Unexpected end');
        err.calcError = 'Ungültiger Ausdruck';
        throw err;
      }

      if (tok.type === 'NUMBER') {
        consume();
        return tok.value;
      }

      if (tok.type === 'LPAREN') {
        consume();
        const value = parseExpression();
        if (!peek() || peek().type !== 'RPAREN') {
          const err = new Error('Missing closing parenthesis');
          err.calcError = 'Klammer nicht geschlossen';
          throw err;
        }
        consume();
        return value;
      }

      const err = new Error('Unexpected token');
      err.calcError = 'Ungültiger Ausdruck';
      throw err;
    }

    try {
      const rawValue = parseExpression();
      if (pos < tokens.length) {
        return { error: 'Ungültiger Ausdruck' };
      }
      return roundResult(rawValue);
    } catch (err) {
      if (err && err.calcError) {
        return { error: err.calcError };
      }
      return { error: 'Ungültiger Ausdruck' };
    }
  }

  function formatExpressionForDisplay(raw) {
    if (!raw) return '0';

    const lexed = tokenize(raw);
    if (lexed.error || lexed.tokens.length === 0) {
      return raw
        .replace(/\*/g, '×')
        .replace(/\//g, '÷')
        .replace(/-/g, '−')
        .replace(/\./g, ',');
    }

    const parts = [];
    const tokens = lexed.tokens;

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      const prev = tokens[i - 1] || null;

      if (tok.type === 'NUMBER') {
        parts.push(formatNumberString(tok.raw));
      } else if (tok.type === 'LPAREN') {
        parts.push('(');
      } else if (tok.type === 'RPAREN') {
        parts.push(')');
      } else if (tok.type === 'OP') {
        const isUnary = !prev || prev.type === 'LPAREN' || prev.type === 'OP';
        const symbol = OPERATOR_SYMBOLS[tok.value];
        if (isUnary && tok.value === '-') {
          parts.push('−');
        } else {
          parts.push(` ${symbol} `);
        }
      }
    }

    return parts.join('').replace(/\s{2,}/g, ' ').trim();
  }

  function getTrailingNumberSegment(raw) {
    const match = raw.match(/([0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?)$/);
    return match ? match[1] : null;
  }

  function countDigits(str) {
    return str.replace(/[^0-9]/g, '').length;
  }

  function isWrappedInOuterParens(expr) {
    if (!expr.startsWith('(') || !expr.endsWith(')')) return false;
    let depth = 0;
    for (let i = 0; i < expr.length; i += 1) {
      if (expr[i] === '(') {
        depth += 1;
      } else if (expr[i] === ')') {
        depth -= 1;
        if (depth === 0 && i < expr.length - 1) {
          return false;
        }
      }
    }
    return depth === 0;
  }

  function extractSimpleBinaryOperation(raw) {
    const lexed = tokenize(raw);
    if (lexed.error) return null;
    const t = lexed.tokens;

    // Muster: NUMBER OP NUMBER oder -NUMBER OP NUMBER
    if (t.length === 3 && t[0].type === 'NUMBER' && t[1].type === 'OP' && t[2].type === 'NUMBER') {
      return { operator: t[1].value, operandRaw: t[2].raw };
    }
    if (
      t.length === 4 &&
      t[0].type === 'OP' &&
      t[0].value === '-' &&
      t[1].type === 'NUMBER' &&
      t[2].type === 'OP' &&
      t[3].type === 'NUMBER'
    ) {
      return { operator: t[2].value, operandRaw: t[3].raw };
    }
    return null;
  }

  function createCalculator() {
    const state = {
      rawExpression: '',
      lastExpression: '',
      justEvaluated: false,
      lastRepeat: null,
      error: null,
      history: [],
    };

    function clear() {
      state.rawExpression = '';
      state.lastExpression = '';
      state.justEvaluated = false;
      state.lastRepeat = null;
      state.error = null;
    }

    function clearHistory() {
      state.history = [];
    }

    function recordHistory(expression, resultValue) {
      state.history.push({
        expression,
        result: formatNumber(resultValue),
      });
    }

    function inputDigit(digit) {
      if (!/^[0-9]$/.test(digit)) return;

      if (state.error || state.justEvaluated) {
        clear();
      }

      const trailing = getTrailingNumberSegment(state.rawExpression);
      if (trailing) {
        if (trailing.includes('e') || trailing.includes('E')) {
          return;
        }
        if (trailing === '0') {
          state.rawExpression = state.rawExpression.slice(0, -1) + digit;
          return;
        }
        if (countDigits(trailing) >= MAX_NUMBER_DIGITS) {
          return;
        }
      }

      state.rawExpression += digit;
    }

    function inputDecimal() {
      if (state.error || state.justEvaluated) {
        clear();
        state.rawExpression = '0.';
        return;
      }

      if (state.rawExpression === '') {
        state.rawExpression = '0.';
        return;
      }

      const lastChar = state.rawExpression.slice(-1);
      if (OPERATOR_SYMBOLS[lastChar] || lastChar === '(') {
        state.rawExpression += '0.';
        return;
      }

      if (lastChar === ')') {
        return;
      }

      const trailing = getTrailingNumberSegment(state.rawExpression);
      if (trailing && (trailing.includes('.') || trailing.includes('e') || trailing.includes('E'))) {
        return;
      }

      state.rawExpression += '.';
    }

    function inputOperator(operator) {
      if (!OPERATOR_SYMBOLS[operator]) return;

      if (state.error) {
        return;
      }

      if (state.justEvaluated) {
        state.justEvaluated = false;
        state.lastExpression = '';
        state.lastRepeat = null;
      }

      if (state.rawExpression === '') {
        state.rawExpression = operator === '-' ? '-' : `0${operator}`;
        return;
      }

      const lastChar = state.rawExpression.slice(-1);

      if (lastChar === '.') {
        state.rawExpression = state.rawExpression.slice(0, -1) + operator;
        return;
      }

      if (lastChar === '(') {
        if (operator === '-') {
          state.rawExpression += '-';
        }
        return;
      }

      if (OPERATOR_SYMBOLS[lastChar]) {
        const beforeLast = state.rawExpression.slice(-2, -1);
        if ((state.rawExpression.length === 1 || beforeLast === '(') && lastChar === '-') {
          if (operator === '+') {
            state.rawExpression = state.rawExpression.slice(0, -1);
          }
          return;
        }
        state.rawExpression = state.rawExpression.slice(0, -1) + operator;
        return;
      }

      state.rawExpression += operator;
    }

    function inputParen(paren) {
      if (paren !== '(' && paren !== ')') return;

      if (state.error) {
        if (paren === ')' && state.rawExpression) {
          state.error = null;
          state.lastExpression = '';
          state.rawExpression += ')';
          return;
        }
        clear();
      }

      if (state.justEvaluated) {
        clear();
      }

      if (paren === '(' && state.rawExpression === '0') {
        state.rawExpression = '(';
        return;
      }

      state.rawExpression += paren;
    }

    function toggleSign() {
      if (state.error) return;

      if (state.justEvaluated) {
        state.justEvaluated = false;
        state.lastExpression = '';
        state.lastRepeat = null;
      }

      const expr = state.rawExpression;
      if (expr === '' || expr === '0') {
        return;
      }

      if (expr === '-') {
        state.rawExpression = '';
        return;
      }

      const lastChar = expr.slice(-1);
      if (OPERATOR_SYMBOLS[lastChar] || lastChar === '(') {
        return;
      }

      // Einzelne Zahl (positiv oder negativ, inkl. Dezimalpunkt / wissenschaftlicher Notation)
      if (/^-?[0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?$/.test(expr)) {
        state.rawExpression = expr.startsWith('-') ? expr.slice(1) : `-${expr}`;
        return;
      }

      // Bereits als -(...) negierter Gesamtausdruck -> Negation wieder aufheben
      if (expr.startsWith('-(') && isWrappedInOuterParens(expr.slice(1))) {
        state.rawExpression = expr.slice(2, -1);
        return;
      }

      // Bereits komplett geklammerter Ausdruck (...) -> -(...)
      if (isWrappedInOuterParens(expr)) {
        state.rawExpression = `-${expr}`;
        return;
      }

      // Zusammengesetzter Ausdruck -> vollständig klammern und negieren: -(...)
      state.rawExpression = `-(${expr})`;
    }

    function evaluate() {
      if (state.error) return;
      if (state.rawExpression === '') return;

      let expressionToEvaluate = state.rawExpression;

      if (state.justEvaluated) {
        if (!state.lastRepeat) return;
        expressionToEvaluate = `${state.rawExpression}${state.lastRepeat.operator}${state.lastRepeat.operandRaw}`;
      }

      const formattedExpr = formatExpressionForDisplay(expressionToEvaluate);
      const outcome = evaluateExpression(expressionToEvaluate);

      if (outcome.error) {
        state.error = outcome.error;
        state.lastExpression = formattedExpr;
        state.justEvaluated = false;
        state.lastRepeat = null;
        return;
      }

      const hasOperation = /[+\-*/()]/.test(expressionToEvaluate.replace(/^-/, ''));
      const fullExpr = `${formattedExpr} =`;

      if (hasOperation) {
        recordHistory(fullExpr, outcome.value);
        state.lastExpression = fullExpr;
      } else {
        state.lastExpression = '';
      }

      state.lastRepeat = extractSimpleBinaryOperation(expressionToEvaluate);
      state.rawExpression = numberToInputString(outcome.value);
      state.justEvaluated = true;
      state.error = null;
    }

    function backspace() {
      if (state.error) {
        state.error = null;
        state.lastExpression = '';
        state.rawExpression = state.rawExpression.slice(0, -1);
        return;
      }

      if (state.justEvaluated) {
        state.lastExpression = '';
        state.justEvaluated = false;
        state.lastRepeat = null;
        if (state.rawExpression.includes('e') || state.rawExpression.includes('E')) {
          state.rawExpression = '';
          return;
        }
      }

      if (state.rawExpression.length <= 1) {
        state.rawExpression = '';
        return;
      }

      const trimmed = state.rawExpression.slice(0, -1);
      state.rawExpression = trimmed === '-' || trimmed === '-0' ? '' : trimmed;
    }

    function getSnapshot() {
      const displayValue = state.error
        ? state.error
        : formatExpressionForDisplay(state.rawExpression);

      const lastChar = state.rawExpression.slice(-1);
      const activeOperator = !state.error && !state.justEvaluated && OPERATOR_SYMBOLS[lastChar]
        ? lastChar
        : null;

      return {
        displayValue,
        expression: state.lastExpression,
        activeOperator,
        hasError: Boolean(state.error),
        history: state.history.slice(),
      };
    }

    return {
      clear,
      clearHistory,
      inputDigit,
      inputDecimal,
      inputOperator,
      inputParen,
      toggleSign,
      evaluate,
      backspace,
      getSnapshot,
    };
  }

  function resolveKeyboardAction(event) {
    if (!event || event.metaKey || event.ctrlKey) return null;

    const { key = '', code = '', altKey = false, shiftKey = false } = event;

    // Vorzeichenwechsel: Option (Alt) + - (unter macOS liefert Option + - je nach Layout „–“, „—“, „−“ oder „-“)
    if (
      altKey &&
      !shiftKey &&
      (key === '-' || key === '–' || key === '—' || key === '−' || code === 'NumpadSubtract')
    ) {
      return { type: 'toggle-sign', selector: '[data-action="toggle-sign"]' };
    }

    if (key === '±' || key === 'F9') {
      return { type: 'toggle-sign', selector: '[data-action="toggle-sign"]' };
    }

    // Andere Alt/Option-Kombinationen (z. B. Browser-Shortcuts) nicht abfangen
    if (altKey) return null;

    if (/^[0-9]$/.test(key)) {
      return { type: 'digit', value: key, selector: `[data-digit="${key}"]` };
    }
    if (key === '+' || key === '-' || key === '*' || key === '/') {
      return { type: 'operator', value: key, selector: `[data-operator="${key}"]` };
    }
    if (key === 'x' || key === 'X') {
      return { type: 'operator', value: '*', selector: '[data-operator="*"]' };
    }
    if (key === '(' || key === ')') {
      return { type: 'paren', value: key, selector: `[data-paren="${key}"]` };
    }
    if (key === ',' || key === '.') {
      return { type: 'decimal', selector: '[data-action="decimal"]' };
    }
    if (key === 'Enter' || key === '=') {
      return { type: 'equals', selector: '[data-action="equals"]' };
    }
    if (key === 'Backspace') {
      return { type: 'backspace', selector: '[data-action="backspace"]' };
    }
    if (key === 'Escape' || key === 'Clear' || key === 'Delete' || key === 'c' || key === 'C') {
      return { type: 'clear', selector: '[data-action="clear"]' };
    }

    return null;
  }

  function initUI() {
    const calculator = createCalculator();
    const displayEl = document.getElementById('display');
    const expressionEl = document.getElementById('expression');
    const tapeListEl = document.getElementById('tape-list');
    const clearTapeBtn = document.getElementById('clear-tape');
    const keypadEl = document.querySelector('.keypad');
    const operatorButtons = Array.from(document.querySelectorAll('[data-operator]'));

    if (!displayEl || !expressionEl || !keypadEl) return;

    let renderedHistoryCount = -1;

    function renderTape(history) {
      if (!tapeListEl) return;
      if (history.length === renderedHistoryCount) return;

      renderedHistoryCount = history.length;
      tapeListEl.textContent = '';

      if (history.length === 0) {
        const emptyEl = document.createElement('p');
        emptyEl.className = 'tape-empty';
        emptyEl.textContent = 'Noch keine Berechnungen';
        tapeListEl.appendChild(emptyEl);
      } else {
        const fragment = document.createDocumentFragment();
        for (const item of history) {
          const row = document.createElement('div');
          row.className = 'tape-entry';

          const exprSpan = document.createElement('span');
          exprSpan.className = 'tape-entry-expression';
          exprSpan.textContent = item.expression;

          const resultSpan = document.createElement('span');
          resultSpan.className = 'tape-entry-result';
          resultSpan.textContent = item.result;

          row.append(exprSpan, resultSpan);
          fragment.appendChild(row);
        }
        tapeListEl.appendChild(fragment);
        tapeListEl.scrollTop = tapeListEl.scrollHeight;
      }

      if (clearTapeBtn) {
        clearTapeBtn.disabled = history.length === 0;
      }
    }

    function updateDisplay() {
      const snapshot = calculator.getSnapshot();
      displayEl.textContent = snapshot.displayValue;
      expressionEl.textContent = snapshot.expression;

      const len = snapshot.displayValue.length;
      displayEl.classList.toggle('is-error', snapshot.hasError);
      displayEl.classList.toggle('is-medium', !snapshot.hasError && len > 10 && len <= 16);
      displayEl.classList.toggle('is-small', !snapshot.hasError && len > 16 && len <= 24);
      displayEl.classList.toggle('is-xs', !snapshot.hasError && len > 24);

      if (!snapshot.hasError) {
        displayEl.scrollLeft = displayEl.scrollWidth;
      }

      for (const button of operatorButtons) {
        const isActive = button.dataset.operator === snapshot.activeOperator;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
      }

      renderTape(snapshot.history);
    }

    function flashButton(selector) {
      const button = keypadEl.querySelector(selector);
      if (!button) return;

      button.classList.add('is-pressed');
      clearTimeout(button._pressTimer);
      button._pressTimer = window.setTimeout(() => {
        button.classList.remove('is-pressed');
      }, 130);
    }

    if (clearTapeBtn) {
      clearTapeBtn.addEventListener('click', () => {
        calculator.clearHistory();
        updateDisplay();
      });
    }

    keypadEl.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button || !keypadEl.contains(button)) return;

      const { digit, operator, paren, action } = button.dataset;

      if (digit !== undefined) {
        calculator.inputDigit(digit);
      } else if (operator) {
        calculator.inputOperator(operator);
      } else if (paren) {
        calculator.inputParen(paren);
      } else if (action === 'decimal') {
        calculator.inputDecimal();
      } else if (action === 'toggle-sign') {
        calculator.toggleSign();
      } else if (action === 'equals') {
        calculator.evaluate();
      } else if (action === 'clear') {
        calculator.clear();
      } else if (action === 'backspace') {
        calculator.backspace();
      }

      updateDisplay();
    });

    document.addEventListener('keydown', (event) => {
      const action = resolveKeyboardAction(event);
      if (!action) return;

      switch (action.type) {
        case 'digit':
          calculator.inputDigit(action.value);
          break;
        case 'operator':
          calculator.inputOperator(action.value);
          break;
        case 'paren':
          calculator.inputParen(action.value);
          break;
        case 'decimal':
          calculator.inputDecimal();
          break;
        case 'toggle-sign':
          calculator.toggleSign();
          break;
        case 'equals':
          calculator.evaluate();
          break;
        case 'backspace':
          calculator.backspace();
          break;
        case 'clear':
          calculator.clear();
          break;
        default:
          return;
      }

      event.preventDefault();
      updateDisplay();
      if (action.selector) {
        flashButton(action.selector);
      }
    });

    updateDisplay();
  }

  function registerServiceWorker() {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    if (!('serviceWorker' in navigator)) return;

    const { protocol, hostname } = window.location;
    const isSecureContext =
      protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
    if (!isSecureContext) return;

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
        // Offline-Registrierung fehlgeschlagen (z. B. eingeschränkter Kontext)
      });
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initUI);
    } else {
      initUI();
    }
    registerServiceWorker();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      createCalculator,
      evaluateExpression,
      formatExpressionForDisplay,
      formatNumber,
      resolveKeyboardAction,
    };
  }
})();
