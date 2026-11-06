// 用途：把图示文本包装为固定渲染器的小部件，显示通过宿主 SDK 授权执行。
export async function showMermaid(input, context) {
  if (
    !input.title?.trim() ||
    input.title.length > 200 ||
    !input.source?.trim() ||
    input.source.length > 20000
  ) {
    throw new TypeError(
      'A title up to 200 characters and diagram source up to 20000 characters are required'
    )
  }
  const source = JSON.stringify(input.source).replaceAll('<', '\\u003c')
  const code = `<style>:root{color-scheme:light dark}body{margin:0;padding:16px;font-family:system-ui,sans-serif}#diagram svg{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><div id="diagram" role="img"></div><pre id="fallback" hidden></pre><script type="module">const source=${source};const target=document.getElementById('diagram');const fallback=document.getElementById('fallback');try{const {default:mermaid}=await import('https://cdn.jsdelivr.net/npm/mermaid@12.3.0/dist/mermaid.esm.min.mjs');mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'neutral'});const result=await mermaid.render('feature-diagram',source);target.innerHTML=result.svg}catch(error){target.textContent='Diagram rendering unavailable';fallback.hidden=false;fallback.textContent=source}</script>`
  await context.host.invoke({
    module: 'velaros:widget',
    operation: 'show',
    input: { title: input.title, code, height: 440 },
  })
  return null
}
