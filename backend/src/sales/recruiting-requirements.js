const terms = [
  'IBM Db2 LUW', 'Db2', 'PostgreSQL', 'Microsoft SQL Server', 'MS SQL Server', 'Oracle Database', 'MySQL', 'MariaDB', 'MongoDB', 'Redis',
  'SQL', 'T-SQL', 'PL/SQL', 'Datenbankadministration', 'Performance-Tuning', 'Backup', 'Recovery', 'Hochverfügbarkeit', 'Replication',
  'Azure', 'AWS', 'Google Cloud', 'Kubernetes', 'Docker', 'Terraform', 'Ansible', 'Linux', 'Windows Server', 'VMware',
  'Microsoft 365', 'Active Directory', 'Entra ID', 'Intune', 'ServiceNow', 'ITIL', 'ITSM', 'IT-Infrastruktur',
  'SAP', 'S/4HANA', 'ABAP', 'Java', 'Spring Boot', 'Python', 'PowerShell', 'JavaScript', 'TypeScript', 'React', 'Angular',
  'Selenium', 'Playwright', 'Cypress', 'Jira', 'Confluence', 'Testautomatisierung', 'Testmanagement', 'CI/CD', 'DevOps',
  'Scrum', 'Kanban', 'Projektmanagement', 'Business-Analyse', 'Requirements Engineering', 'ISO 27001', 'BSI IT-Grundschutz',
];

function detectRequirements(text) {
  const clean = text.normalize('NFKC').replaceAll(/[‐‑–]/g, '-').replaceAll(/\s+/g, ' ');
  const known = terms.filter(term => {
    const pattern = term.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
    return new RegExp('(?:^|[^\\p{L}\\p{N}])' + pattern + '(?=$|[^\\p{L}\\p{N}])', 'iu').test(clean);
  });
  const result = known.filter(term => !known.some(other => other !== term && other.toLowerCase().includes(' ' + term.toLowerCase())));
  const explicit = /(?:^|\n)\s*(?:kenntnisse|technologien|skills|zertifikate|muss-kriterien)\s*:\s*([^\n.]{1,260})/giu;
  for (const match of text.matchAll(explicit)) {
    for (const item of match[1].split(/[,;|]/).map(value => value.trim())) {
      if (item.length >= 2 && item.length <= 60 && item.split(/\s+/).length <= 6 &&
          !result.some(term => term.toLowerCase() === item.toLowerCase())) result.push(item);
    }
  }
  return result.slice(0, 30);
}

async function advertisementRequirements(description, file) {
  let attachmentText = '';
  if (file) {
    try {
      attachmentText = /\.pdf$/i.test(file.name)
        ? (await require('../fibu/pdf').extract(file.bytes)).text : require('./word-text')(file.bytes);
    } catch { /* The original remains available even when text extraction fails. */ }
  }
  return { requirements: detectRequirements(description + '\n' + attachmentText.slice(0, 100000)),
    attachmentReadable: file ? Boolean(attachmentText.trim()) : undefined };
}

module.exports = { advertisementRequirements };
