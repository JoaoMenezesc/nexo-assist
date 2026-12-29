import { Fragment } from 'react';

/** O modelo às vezes usa **negrito**. Isto cobre negrito e quebra de linha, sem trazer um parser de Markdown. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split('\n').map((line, lineIndex) => (
        <Fragment key={lineIndex}>
          {lineIndex > 0 && <br />}
          {line.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
            part.startsWith('**') && part.endsWith('**') ? <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong> : <Fragment key={index}>{part}</Fragment>,
          )}
        </Fragment>
      ))}
    </>
  );
}
