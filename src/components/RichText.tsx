import { Fragment } from "react";
import { richTextTokens } from "../logic/richText";

/** 统一渲染效果文本：元素伤害的倍率与属性词按元素色显示。 */
export default function RichText({ text }: { text: string }) {
  return (
    <>
      {richTextTokens(text).map((token, index) =>
        token.tone ? (
          <span key={index} className={`skill-text-${token.tone}`}>
            {token.text}
          </span>
        ) : (
          <Fragment key={index}>{token.text}</Fragment>
        ),
      )}
    </>
  );
}
