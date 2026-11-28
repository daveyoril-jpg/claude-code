const TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Propose le téléchargement d'un fichier (Excel par défaut) dans le navigateur. */
export function telecharger(nomFichier: string, donnees: BlobPart, type = TYPE_XLSX): void {
  const blob = new Blob([donnees], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomFichier;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
