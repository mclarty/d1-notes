const TABLE_PATTERN = /(?:<div class="table-scroll">)?<table\b[\s\S]*?<\/table>(?:<\/div>)?/gi;

export function wrapRenderedTables(html: string): string {
  return html.replace(TABLE_PATTERN, (match) => {
    if (match.startsWith('<div class="table-scroll">')) {
      return match;
    }
    return `<div class="table-scroll">${match}</div>`;
  });
}
