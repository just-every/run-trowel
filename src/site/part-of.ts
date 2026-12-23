// The last line of every page of the public product site. A company's own installation serves none of these pages.
const line = '<p style="position:relative;z-index:1;margin:0;padding:18px 16px 22px;text-align:center;font-size:15px;color:#17212a">'
  + 'Part of <a href="https://justevery.com/" style="color:inherit;text-decoration:underline;text-underline-offset:3px">JustEvery</a></p>'

export const partOf = (html: string) => html.replace(/<\/body>/, line + '</body>')
