import React from 'react';
import { FaInbox } from 'react-icons/fa';

/**
 * ReportTable — A global, premium data-table component for all system reports.
 */
export default function ReportTable({ 
  columns = [], 
  data = [], 
  emptyIcon = null, 
  emptyTitle = 'No records found', 
  emptyText = 'Adjust your filters or try a different search.',
  footer = null,
  accentColor = '#f97316',
  expandedRowId = null,
  expandedRowContent = null
}) {
  const renderCell = (col, row, rowIdx) => (col.render ? col.render(row, rowIdx) : row[col.key]);

  // Phone layout: the first column is the card title, columns with a label become label/value pairs,
  // and label-less columns (row actions) go in a footer. The table itself is hidden on phones.
  // A column flagged `cardTitle: true` becomes the card title; otherwise the first column does.
  const firstCol = columns.find(c => c.cardTitle) || columns[0];
  const restCols = columns.filter(c => c !== firstCol);
  const pairCols = restCols.filter(c => c.label);
  const actionCols = restCols.filter(c => !c.label);

  return (
    <>
    <div className="rt-cards">
      {data.length > 0 ? data.map((row, rowIdx) => {
        const rowId = row.id || rowIdx;
        return (
          <div className="rt-card" key={rowId}>
            {firstCol && <div className="rt-card-head">{renderCell(firstCol, row, rowIdx)}</div>}
            {pairCols.length > 0 && (
              <div className="rt-card-grid">
                {pairCols.map((col, i) => (
                  <div className="rt-card-cell" key={col.key || i}>
                    <span className="rt-card-label">{col.label}</span>
                    <div className="rt-card-value">{renderCell(col, row, rowIdx)}</div>
                  </div>
                ))}
              </div>
            )}
            {actionCols.length > 0 && (
              <div className="rt-card-actions">
                {actionCols.map((col, i) => <div key={col.key || i}>{renderCell(col, row, rowIdx)}</div>)}
              </div>
            )}
            {expandedRowId && expandedRowContent && expandedRowId === rowId && (
              <div className="rt-card-expanded">{expandedRowContent(row)}</div>
            )}
          </div>
        );
      }) : (
        <div className="empty-cell rt-card">
          <div className="empty-icon">{emptyIcon || <FaInbox />}</div>
          <h3>{emptyTitle}</h3>
          <p>{emptyText}</p>
        </div>
      )}
    </div>
    <div className="table-container">
      <table className="premium-table">
        <thead>
          <tr>
            {columns.map((col, idx) => (
              <th 
                key={col.key || idx} 
                className={col.align === 'right' ? 'rt-right' : col.align === 'center' ? 'rt-center' : ''}
                style={col.width ? { width: col.width } : {}}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.length > 0 ? (
            data.map((row, rowIdx) => (
              <React.Fragment key={row.id || rowIdx}>
                <tr>
                  {columns.map((col, colIdx) => (
                    <td 
                      key={col.key || colIdx}
                      className={col.align === 'right' ? 'rt-right' : col.align === 'center' ? 'rt-center' : ''}
                    >
                      {col.render ? col.render(row, rowIdx) : row[col.key]}
                    </td>
                  ))}
                </tr>
                {expandedRowId && expandedRowContent && expandedRowId === (row.id || rowIdx) && (
                  <tr className="expanded-row">
                    <td colSpan={columns.length} style={{ padding: 0, border: 'none' }}>
                      {expandedRowContent(row)}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))
          ) : (
            <tr>
              <td colSpan={columns.length}>
                <div className="empty-cell">
                  <div className="empty-icon">{emptyIcon || <FaInbox />}</div>
                  <h3>{emptyTitle}</h3>
                  <p>{emptyText}</p>
                </div>
              </td>
            </tr>
          )}
        </tbody>
        {footer && data.length > 0 && (
          <tfoot>
            {footer}
          </tfoot>
        )}
      </table>
    </div>

      <style jsx>{`
        .rt-cards { display: none; }
        @media (max-width: 768px) {
          .table-container { display: none; }
          .rt-cards { display: flex; flex-direction: column; gap: 10px; }
          .rt-card { background: white; border: 1px solid #e2e8f0; border-left: 4px solid ${accentColor || '#f97316'}; border-radius: 14px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; min-width: 0; box-shadow: 0 2px 10px rgba(0,0,0,0.03); }
          .rt-card-head { font-size: 14px; font-weight: 800; color: #0f172a; min-width: 0; word-break: break-word; }
          .rt-card-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
          .rt-card-cell { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
          .rt-card-label { font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; }
          .rt-card-value { font-size: 13px; font-weight: 600; color: #1e293b; min-width: 0; word-break: break-word; }
          .rt-card-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 10px; border-top: 1px solid #f1f5f9; }
          .rt-card-expanded { overflow-x: auto; border-top: 1px solid #f1f5f9; padding-top: 10px; }
        }
      `}</style>

      <style jsx>{`
        .table-container {
          width: 100%;
          overflow-x: auto;
          background: white;
          border: 1px solid #e2e8f0;
          border-radius: 16px;
          box-shadow: 0 1px 3px rgba(0,0,0,0.02);
          padding: 0;
        }
        .premium-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
          text-align: left;
          min-width: 700px;
        }
        .premium-table th {
          padding: 14px 20px;
          background: #ffffff;
          color: #64748b;
          font-weight: 700;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          border-bottom: 2px solid ${accentColor || '#FF7A00'};
          white-space: nowrap;
        }
        .premium-table td {
          padding: 14px 20px;
          border-bottom: 1px solid #f1f5f9;
          color: #1e293b;
          vertical-align: middle;
          font-weight: 500;
        }
        .premium-table tbody tr:hover td {
          background-color: #fffbf5;
        }
        .premium-table tbody tr:last-child td {
          border-bottom: none;
        }
        .rt-right { text-align: right; }
        .rt-center { text-align: center; }
        
        .empty-cell {
          padding: 60px 20px;
          text-align: center;
          display: flex;
          flex-direction: column;
          align-items: center;
        }
        .empty-icon {
          font-size: 40px;
          color: #e2e8f0;
          margin-bottom: 16px;
        }
        .empty-cell h3 {
          margin: 0 0 8px;
          font-size: 15px;
          font-weight: 800;
          color: #475569;
        }
        .empty-cell p {
          margin: 0;
          font-size: 12px;
          color: #94a3b8;
        }
        
        tfoot td {
          padding: 16px 20px;
          background: #f8fafc;
          border-top: 1px solid #e2e8f0;
          font-weight: 800;
          color: #0f172a;
        }
      `}</style>
    </>
  );
}
