import { formaterMontant } from '../../domain/montant';
import type { Controle } from '../../etats/bilan';
import type { Cellule, Section } from '../../export/etats-tableaux';

/** Montant sans l'unité (rappelée en tête d'écran) ; null = N-1 inconnu. */
function texteCellule(c: Cellule | undefined): string {
  if (c === null || c === undefined) return '—';
  return typeof c === 'number' ? formaterMontant(c).replace(/ FCFA$/, '') : c;
}

/** Tableaux défilants d'un ou plusieurs états, tels que les exports les mettent en forme. */
export function TableauxEtat({ sections }: { sections: Section[] }) {
  return (
    <>
      {sections.map((s) => (
        <div key={s.feuille} className="etat">
          <h3>{s.titre}</h3>
          {s.tableaux.map((t, n) => (
            <div key={n}>
              {t.sousTitre && <h4>{t.sousTitre}</h4>}
              <div className="tableau-defilant">
                <table>
                  <thead><tr>{t.colonnes.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                  <tbody>
                    {t.lignes.map((l, i) => (
                      <tr key={i} className={l.gras ? 'total' : undefined}>
                        {t.colonnes.map((_, j) => (
                          <td key={j} className={typeof l.cellules[j] === 'number' || l.cellules[j] === null ? 'num' : undefined}>
                            {j < l.cellules.length ? texteCellule(l.cellules[j]) : ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/** Bloc « Contrôles » : vert si le contrôle est vérifié, rouge avec l'écart sinon. */
export function BlocControles({ controles }: { controles: Controle[] }) {
  return (
    <section className="carte controles" aria-labelledby="titre-controles">
      <h2 id="titre-controles">Contrôles</h2>
      <ul className="liste-simple">
        {controles.map((c, i) => (
          <li key={i} className={c.ok ? 'ok' : 'echec'}>
            <span>{c.ok ? '✓' : '✗'} {c.libelle}{c.ok ? '' : ` — écart ${formaterMontant(c.ecart)}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
