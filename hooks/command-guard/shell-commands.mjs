// Read literal command words without executing the shell or expanding variables.
const shellTokens = /[ \t\r]+|#[^\n]*|&>>?|(?:\d+)?(?:<<-|<<<|<<|>>|<>|>&|<&|[<>])|&&|\|\||[;\n|&()]/;
const windowsSingle = "'\u2018\u2019\u201a\u201b";
const windowsDouble = '"\u201c\u201d\u201e\u201f';
const windowsWords = new RegExp(
  `(?:[${windowsSingle}](?:[^${windowsSingle}]|([${windowsSingle}])\\1)*[${windowsSingle}]`
  + `|[${windowsDouble}](?:\\x60(?:\\r?\\n|[\\s\\S])|[^${windowsDouble}\\x60])*[${windowsDouble}]`
  + `|\\x60(?:\\r?\\n|[\\s\\S])|[^\\s${windowsSingle}${windowsDouble}\\x60;&|()<>])+`,
);
const separators = new Set(['\n', ';', '&&', '||', '|', '&', '(', ')']);
const commandPrefixes = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);
const backticks = /\x60((?:\\[\s\S]|[^\x60\\])*)\x60/y;
const operators = new RegExp(shellTokens.source, 'y');

function readSubstitution(input, start, depth) {
  if (depth >= 4) throw new SyntaxError('Shell substitution nesting');
  let parentheses = 0;
  let commandStart = true;
  for (let index = start; index < input.length;) {
    operators.lastIndex = index;
    const operator = operators.exec(input)?.[0];
    if (operator) {
      if (operator === ')' && parentheses === 0) return index;
      if (operator === '(') parentheses++;
      if (operator === ')') parentheses--;
      if (/^\d*<<-?$/.test(operator)) throw new SyntaxError('Here-document in substitution');
      if (separators.has(operator)) commandStart = true;
      index += operator.length;
      continue;
    }
    const { end } = posixWord(input, index, depth + 1);
    const raw = input.slice(index, end).replace(/\\\n/g, '');
    // A case arm's closing parenthesis cannot delimit the substitution.
    if (commandStart && raw === 'case') throw new SyntaxError('Case in substitution');
    if (raw && !commandPrefixes.has(raw)) commandStart = false;
    index = end;
  }
  throw new SyntaxError('Unclosed shell substitution');
}

function posixWord(input, start, depth = 0, onSubstitution, delimiter = false) {
  let value = '';
  let quote = '';
  let index = start;
  while (index < input.length) {
    const char = input[index];
    const next = input[index + 1];
    if (!quote && /[\s;&|()<>]/.test(char)) break;
    if (char === quote || (!quote && /['"]/.test(char))) {
      quote = quote ? '' : char;
    } else if (char === '\\' && quote !== "'" && (!quote || /[$"\\\x60\n]/.test(next ?? ''))) {
      if (next === undefined) throw new SyntaxError('Unclosed shell escape');
      if (next !== '\n') value += next;
      index++;
    } else if (!delimiter && quote !== "'" && char === '$' && next === '(') {
      const end = readSubstitution(input, index + 2, depth);
      onSubstitution?.(input.slice(index + 2, end));
      value += input.slice(index, end + 1);
      index = end;
    } else if (!delimiter && quote !== "'" && char === '\x60') {
      backticks.lastIndex = index;
      const match = backticks.exec(input);
      if (!match) throw new SyntaxError('Unclosed backticks');
      onSubstitution?.(match[1]);
      value += match[0];
      index = backticks.lastIndex - 1;
    } else {
      value += char;
    }
    index++;
  }
  if (quote || index === start) throw new SyntaxError('Incomplete shell word');
  return { end: index, value };
}

function windowsWord(raw) {
  let word = '';
  let quote = '';
  for (let i = 0; i < raw.length; i++) {
    const char = windowsSingle.includes(raw[i]) ? "'" : windowsDouble.includes(raw[i]) ? '"' : raw[i];
    if (quote === char) {
      if (char === "'" && raw[i] === raw[i + 1]) {
        word += raw[i];
        i++;
      } else {
        quote = '';
      }
    } else if (!quote && (char === '"' || char === "'")) {
      quote = char;
    } else if (char === '\x60' && quote !== "'") {
      if (raw.slice(i + 1, i + 3) === '\r\n') i++;
      else if (raw[i + 1] !== '\n') word += raw[i + 1] ?? '';
      i++;
    } else {
      word += raw[i];
    }
  }
  return word;
}

export function* shellCommands(input, windows, onSubstitution) {
  const tokens = new RegExp(shellTokens.source + (windows ? '|' + windowsWords.source : ''), 'y');
  let words = [];
  let redirect = '';
  const documents = [];

  while (tokens.lastIndex < input.length) {
    const start = tokens.lastIndex;
    const match = tokens.exec(input);
    const hereDocument = redirect === '<<' || redirect === '<<-';
    if (!match && windows) break;
    if (!match) {
      const { end, value } = posixWord(input, start, 0, onSubstitution, hereDocument);
      if (hereDocument) documents.push({ delimiter: value, stripTabs: redirect === '<<-' });
      if (!redirect && input.slice(start, end) !== '\\\n') words.push(value);
      redirect = '';
      tokens.lastIndex = end;
      continue;
    }
    const raw = match[0];
    if (/^[ \t\r#]/.test(raw)) continue;
    if (separators.has(raw)) {
      if (words.length) yield words;
      words = [];
      redirect = '';
      if (raw === '\n') {
        for (const { delimiter, stripTabs } of documents.splice(0)) {
          let terminated = false;
          while (tokens.lastIndex < input.length) {
            const end = input.indexOf('\n', tokens.lastIndex);
            const line = input.slice(tokens.lastIndex, end === -1 ? input.length : end)
              .replace(/\r$/, '');
            tokens.lastIndex = end === -1 ? input.length : end + 1;
            if ((stripTabs ? line.replace(/^\t+/, '') : line) === delimiter) {
              terminated = true;
              break;
            }
          }
          if (!terminated) return;
        }
      }
      continue;
    }
    if (/^(?:&>|\d*[<>])/.test(raw)) {
      redirect = raw.replace(/^\d+/, '');
      continue;
    }
    if (/^\x60\r?\n$/.test(raw)) continue;
    const word = windowsWord(raw);
    if (redirect === '<<' || redirect === '<<-') {
      documents.push({ delimiter: word, stripTabs: redirect === '<<-' });
    }
    if (!redirect) words.push(word);
    redirect = '';
  }
  if (words.length) yield words;
}
