import React, { useState, useEffect } from 'react';
import { useCurrencyDecimals } from '../../../../hooks/useCurrencyConfig';
import Head from 'next/head';
import { useRouter } from 'next/router';
import DashboardLayout from '../../../../components/DashboardLayout';
import { hrService } from '../../../../services/hrService';
import api from '../../../../utils/api';
import { downloadPayslipPdf } from '../../../../utils/payslipPdf';
import { FaMoneyCheckAlt, FaPlay, FaFileDownload, FaEye, FaSync, FaTrash, FaPrint, FaCheck } from 'react-icons/fa';
import { formatTzDate } from '../../../../utils/timezoneUtils';
import { useCurrencySymbol } from '../../../../hooks/useCurrencySymbol';
import { useNotification } from '../../../../context/NotificationContext';
import NiceSelect from '../../../../components/NiceSelect';
import PremiumDateTimePicker from '../../../../components/PremiumDateTimePicker';
import HrInfoButton from '../../../../components/hr/HrInfoButton';
import { HistTableWrap, HistTable, HistActionGroup } from '../../../../components/PremiumOrdersUI';

export default function PayrollDashboard({ embedded = false }) {
  const currencyDecimals = useCurrencyDecimals();
  const currencySymbol = useCurrencySymbol();
  const { notify, showConfirm } = useNotification();
  const router = useRouter();
  const [payrollRuns, setPayrollRuns] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  
  // New Run Form State
  const [newRunName, setNewRunName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Salary Slips Modal State
  const [selectedRun, setSelectedRun] = useState(null);
  const [slips, setSlips] = useState([]);
  const [isLoadingSlips, setIsLoadingSlips] = useState(false);
  const [showSlipsModal, setShowSlipsModal] = useState(false);
  
  // Printable Payslip State
  const [selectedSlipForPrint, setSelectedSlipForPrint] = useState(null);

  // Sync Modal State
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncRunId, setSyncRunId] = useState(null);
  const [syncPaymentMethod, setSyncPaymentMethod] = useState('');
  const [expensePaymentTypes, setExpensePaymentTypes] = useState([]);

  useEffect(() => {
    if (!embedded) {
      router.replace('/owner/hr?tab=payroll');
    }
  }, [embedded, router]);

  useEffect(() => {
    fetchPayrollRuns();
    fetchPaymentTypes();
  }, []);

  const fetchPaymentTypes = async () => {
    try {
      const res = await api.get('/api/v1/payment-types?applicableFor=EXPENSES');
      if (res?.data?.success && Array.isArray(res?.data?.data)) {
        const activeTypes = res.data.data.filter(pt => (pt.isActive ?? pt.isactive ?? 'Y') === 'Y');
        setExpensePaymentTypes(activeTypes);
      }
    } catch (err) {
      console.warn('Failed to fetch branch expense payment types:', err);
    }
  };


  const fetchPayrollRuns = async () => {
    try {
      setIsLoading(true);
      const res = await hrService.getAllPayrollRuns();
      setPayrollRuns(res.data || []);
    } catch (error) {
      console.error("Failed to fetch payroll runs", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleInitiateRun = async (e) => {
    e.preventDefault();
    const trimmedName = newRunName.trim();
    if (!trimmedName) {
      notify('error', 'Payroll run name cannot be empty.');
      return;
    }
    if (!startDate || !endDate) {
      notify('error', 'Please select both Start Date and End Date.');
      return;
    }
    if (new Date(startDate) > new Date(endDate)) {
      notify('error', 'Start Date cannot be after End Date.');
      return;
    }
    const startYear = new Date(startDate).getFullYear();
    const endYear = new Date(endDate).getFullYear();
    if (startYear < 2000 || startYear > 2100 || endYear < 2000 || endYear > 2100) {
      notify('error', 'Invalid date range: Year must be between 2000 and 2100.');
      return;
    }

    try {
      setIsRunning(true);
      await hrService.initiatePayrollRun({
        name: trimmedName,
        startDate: startDate,
        endDate: endDate
      });
      notify('success', 'Payroll calculation complete.');
      setNewRunName('');
      setStartDate('');
      setEndDate('');
      fetchPayrollRuns();
    } catch (error) {
      console.error("Failed to run payroll", error);
      const errMsg = error.response?.data?.message || error.response?.data?.error || error.message || 'Error running payroll.';
      notify('error', errMsg);
    } finally {
      setIsRunning(false);
    }
  };

  const handleViewSlips = async (run) => {
    setSelectedRun(run);
    setShowSlipsModal(true);
    try {
      setIsLoadingSlips(true);
      const res = await hrService.getSlipsForRun(run.id);
      setSlips(res.data || []);
    } catch (error) {
      console.error("Failed to fetch slips", error);
      notify('error', 'Failed to fetch salary slips.');
    } finally {
      setIsLoadingSlips(false);
    }
  };

  const handleDownloadACH = async (runId) => {
    try {
      const response = await hrService.downloadAchExport(runId);
      if (response.data instanceof Blob && response.data.type && response.data.type.includes('application/json')) {
        const text = await response.data.text();
        try {
          const json = JSON.parse(text);
          notify('error', json.message || 'Failed to download ACH file.');
          return;
        } catch (e) {}
      }
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `ACH_Export_${runId}.txt`);
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      console.error("Failed to download ACH", error);
      let msg = "Failed to download ACH file.";
      if (error.response?.data instanceof Blob) {
        try {
          const text = await error.response.data.text();
          const json = JSON.parse(text);
          if (json.message) msg = json.message;
        } catch (e) {}
      } else if (error.response?.data?.message) {
        msg = error.response.data.message;
      }
      notify('error', msg);
    }
  };

  const openSyncModal = (runId) => {
    setSyncRunId(runId);
    if (expensePaymentTypes && expensePaymentTypes.length > 0) {
      const firstType = expensePaymentTypes[0];
      const defaultVal = firstType.code || firstType.name || (firstType.displayName ? firstType.displayName.toUpperCase() : 'CASH');
      setSyncPaymentMethod(defaultVal);
    } else {
      setSyncPaymentMethod('CASH');
    }
    setShowSyncModal(true);
  };


  const confirmSyncAccounting = async () => {
    if (!syncRunId) return;
    try {
      setIsLoading(true);
      await hrService.syncToAccounting(syncRunId, syncPaymentMethod);
      notify('success', 'Payroll synchronized with Accounting Expenses.');
      setShowSyncModal(false);
      setSyncRunId(null);
      fetchPayrollRuns();
    } catch (error) {
      console.error("Failed to sync accounting", error);
      notify('error', error.response?.data?.message || error.message || 'Failed to sync with accounting.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeleteRun = (runId) => {
    showConfirm({
      title: 'Delete payroll run?',
      message: 'This deletes the payroll run and all its generated payslips. This cannot be undone.',
      type: 'warning',
      onConfirm: async () => {
        try {
          await hrService.deletePayrollRun(runId);
          fetchPayrollRuns();
        } catch (error) {
          console.error('Failed to delete payroll run', error);
          notify('error', 'Failed to delete payroll run.');
        }
      },
    });
  };

  return (
    <DashboardLayout title="Payroll Processing" subtitle="Calculate salaries, generate payslips, and export banking files." bare={embedded}>
      <Head>
        <title>Payroll | Cafe QR</title>
      </Head>

      <div className="payroll-wrapper">
        
        {/* Initiate New Run Section */}
        <div className="initiate-card glass-panel">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <h3><FaPlay className="text-orange-500" /> Initiate Payroll Run</h3>
              <HrInfoButton title="How a payroll run is calculated">
                <p style={{ margin: '0 0 8px' }}>Choose a start and end date, then run the engine. For each active employee it calculates:</p>
                <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>
                  <li>Base pay (monthly salary, or hourly rate × worked hours)</li>
                  <li>Overtime, using the multiplier set in HR Settings</li>
                  <li>Earnings and deductions from each employee&apos;s salary rules</li>
                  <li>Advance installments and unpaid leave</li>
                </ul>
                <p style={{ margin: 0 }}>Amounts use the default currency from Currency Master.</p>
              </HrInfoButton>
            </div>
            <p>Select the date range to automatically calculate base pay, hourly wages, and deductions.</p>
          </div>

          <form className="run-form" onSubmit={handleInitiateRun}>
            <div className="form-group">
              <label>Run Name</label>
              <input
                type="text"
                placeholder="e.g. September 2026 Payroll"
                value={newRunName}
                onChange={(e) => setNewRunName(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label>Start Date</label>
              <PremiumDateTimePicker
                dateOnly
                value={startDate}
                onChange={(val) => setStartDate(val)}
              />
            </div>
            <div className="form-group">
              <label>End Date</label>
              <PremiumDateTimePicker
                dateOnly
                value={endDate}
                onChange={(val) => setEndDate(val)}
              />
            </div>
            <button type="submit" className="btn-primary" disabled={isRunning}>
              {isRunning ? 'Calculating...' : 'Run Payroll Engine'}
            </button>
          </form>
        </div>

        {/* History Section */}
        <h3 className="section-title">Past Payroll Runs</h3>
        <HistTableWrap>
          {isLoading ? (
            <div className="loading-state">Loading history...</div>
          ) : (
            <HistTable>
              <thead>
                <tr>
                  <th>Run Name</th>
                  <th>Period</th>
                  <th>Total Payout</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {payrollRuns.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="empty-state">No payroll runs found.</td>
                  </tr>
                ) : (
                  payrollRuns.map(run => {
                    const formatPeriodDate = (dateVal) => {
                      if (!dateVal) return 'N/A';
                      return formatTzDate(dateVal, null, { format: 'date' });
                    };
                    return (
                      <tr key={run.id}>
                        <td className="font-bold">{run.name}</td>
                        <td>{formatPeriodDate(run.startDate)} – {formatPeriodDate(run.endDate)}</td>
                        <td className="text-emerald font-bold">{currencySymbol}{run.totalAmount?.toFixed(currencyDecimals) || '0.00'}</td>
                        <td>
                          <span className={`status-badge ${(run.status || 'COMPLETED').toLowerCase()}`}>
                            {run.status || 'COMPLETED'}
                          </span>
                        </td>
                        <td>
                        <HistActionGroup>
                          <button 
                            className="btn-action view" 
                            title="View Slips"
                            onClick={() => handleViewSlips(run)}
                          >
                            <FaEye /> Slips
                          </button>
                          <button 
                            className="btn-action download" 
                            title="Download ACH NACHA format"
                            onClick={() => handleDownloadACH(run.id)}
                          >
                            <FaFileDownload /> ACH
                          </button>
                          {run.status !== 'PAID' ? (
                            <button 
                              className="btn-action sync" 
                              title="Sync to Accounting Expenses"
                              onClick={() => openSyncModal(run.id)}
                            >
                              <FaSync /> Sync
                            </button>
                          ) : (
                            <span 
                              className="btn-action synced" 
                              style={{ background: '#dcfce7', color: '#15803d', cursor: 'default' }}
                              title="Already Synced with Accounting"
                            >
                              <FaCheck /> Synced
                            </span>
                          )}
                          <button 
                            className="btn-action delete" 
                            title="Delete Payroll Run"
                            onClick={() => handleDeleteRun(run.id)}
                          >
                            <FaTrash /> Delete
                          </button>
                        </HistActionGroup>
                      </td>
                    </tr>
                  );
                })
                )}
              </tbody>
            </HistTable>
          )}
        </HistTableWrap>
      </div>

      {/* Salary Slips Modal */}
      {showSlipsModal && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel modal-wide">
            <div className="modal-header-flex">
              <div>
                <h3>Salary Slips - {selectedRun?.name}</h3>
                <p className="modal-sub">
                  {selectedRun && `${formatTzDate(selectedRun.startDate, null, { format: 'date' })} - ${formatTzDate(selectedRun.endDate, null, { format: 'date' })}`}
                </p>
              </div>
              <button className="btn-secondary" onClick={() => setShowSlipsModal(false)}>Close</button>
            </div>

            <HistTableWrap>
              {isLoadingSlips ? (
                <div className="loading-state">Loading generated salary slips...</div>
              ) : (
                <HistTable>
                  <thead>
                    <tr>
                      <th>Employee Name</th>
                      <th>Worked Hours</th>
                      <th>Unpaid Leave Days</th>
                      <th>Gross Pay</th>
                      <th>Total Deductions</th>
                      <th>Net Pay</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slips.length === 0 ? (
                      <tr>
                        <td colSpan="8" className="empty-state">No salary slips generated for this run.</td>
                      </tr>
                    ) : (
                      slips.map(slip => (
                        <tr key={slip.id}>
                          <td className="font-bold text-slate">{slip.employeeName}</td>
                          <td>
                            <div>{slip.totalWorkedHours !== null ? `${slip.totalWorkedHours} hrs` : 'N/A'}</div>
                            {slip.overtimeHours > 0 && (
                              <div style={{ fontSize: '11px', color: '#d97706', fontWeight: 600 }}>
                                ({slip.regularHours != null ? slip.regularHours : (slip.totalWorkedHours - slip.overtimeHours)} reg + {slip.overtimeHours} OT)
                              </div>
                            )}
                          </td>
                          <td>{slip.totalUnpaidLeaveDays !== null ? `${slip.totalUnpaidLeaveDays} days` : '0 days'}</td>
                          <td className="font-bold">{currencySymbol}{slip.grossPay?.toFixed(currencyDecimals)}</td>
                          <td className="font-bold text-red">-{currencySymbol}{slip.totalDeductions?.toFixed(currencyDecimals)}</td>
                          <td className="font-bold text-green">{currencySymbol}{slip.netPay?.toFixed(currencyDecimals)}</td>
                          <td>
                            <span className="status-badge processed">{slip.status}</span>
                          </td>
                          <td>
                            <button
                              className="btn-action view"
                              title="Print Official Payslip"
                              onClick={() => setSelectedSlipForPrint(slip)}
                            >
                              <FaPrint /> Print
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </HistTable>
              )}
            </HistTableWrap>
          </div>
        </div>
      )}

      {/* Printable Payslip Modal */}
      {selectedSlipForPrint && (
        <div className="modal-overlay payslip-modal-overlay">
          <div className="modal-content glass-panel payslip-printable-container">
            <div className="no-print modal-header-flex" style={{ marginBottom: '16px' }}>
              <h3>Official Employee Payslip</h3>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button className="btn-primary" onClick={() => downloadPayslipPdf(selectedSlipForPrint, selectedRun)} style={{ height: '38px', padding: '8px 16px' }}>
                  <FaFileDownload /> Download PDF
                </button>
                <button className="btn-secondary" onClick={() => setSelectedSlipForPrint(null)}>
                  Close
                </button>
              </div>
            </div>

            {/* Printable Slip Content */}
            <div id="printable-payslip" className="payslip-card">
              <div className="payslip-header">
                <div className="company-info">
                  <h2>CAFE QR RESTAURANT</h2>
                  <p>Official Payroll Statement & Employee Payslip</p>
                </div>
                <div className="pay-period-box">
                  <span className="label">PAY PERIOD</span>
                  <span className="value">
                    {selectedRun ? `${formatTzDate(selectedRun.startDate, null, { format: 'date' })} - ${formatTzDate(selectedRun.endDate, null, { format: 'date' })}` : 'N/A'}
                  </span>
                </div>
              </div>

              <hr className="divider" />

              <div className="emp-details-grid">
                <div>
                  <span className="meta-label">EMPLOYEE NAME</span>
                  <div className="meta-value">{selectedSlipForPrint.employeeName}</div>
                </div>
                <div>
                  <span className="meta-label">EMPLOYEE ID</span>
                  <div className="meta-value">{selectedSlipForPrint.employeeId ? selectedSlipForPrint.employeeId.substring(0,8).toUpperCase() : 'N/A'}</div>
                </div>
                <div>
                  <span className="meta-label">WORKED HOURS</span>
                  <div className="meta-value">
                    {selectedSlipForPrint.overtimeHours > 0
                      ? `${selectedSlipForPrint.regularHours != null ? selectedSlipForPrint.regularHours : (selectedSlipForPrint.totalWorkedHours - selectedSlipForPrint.overtimeHours)} reg / ${selectedSlipForPrint.overtimeHours} OT`
                      : `${selectedSlipForPrint.totalWorkedHours ?? '—'} hrs`}
                  </div>
                </div>
                <div>
                  <span className="meta-label">UNPAID LEAVES</span>
                  <div className="meta-value">{selectedSlipForPrint.totalUnpaidLeaveDays ?? 0} days</div>
                </div>
              </div>

              <div className="pay-breakdown-tables">
                <div className="breakdown-box">
                  <h4>EARNINGS</h4>
                  <table className="mini-table">
                    <tbody>
                      <tr>
                        <td>Base / Regular Pay</td>
                        <td className="amount font-bold">
                          {currencySymbol}{((selectedSlipForPrint.grossPay || 0) - (selectedSlipForPrint.overtimePay || 0)).toFixed(currencyDecimals)}
                        </td>
                      </tr>
                      {selectedSlipForPrint.overtimeHours > 0 && (
                        <tr>
                          <td>Overtime Pay ({selectedSlipForPrint.overtimeHours} hrs OT)</td>
                          <td className="amount font-bold" style={{ color: '#d97706' }}>
                            +{currencySymbol}{(selectedSlipForPrint.overtimePay || 0).toFixed(currencyDecimals)}
                          </td>
                        </tr>
                      )}
                      <tr style={{ borderTop: '1px solid #e2e8f0', fontWeight: 'bold' }}>
                        <td>Total Gross Pay</td>
                        <td className="amount font-bold">{currencySymbol}{selectedSlipForPrint.grossPay?.toFixed(currencyDecimals)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="breakdown-box">
                  <h4>DEDUCTIONS</h4>
                  <table className="mini-table">
                    <tbody>
                      <tr>
                        <td>Total Deductions & Advances</td>
                        <td className="amount font-bold text-red">-{currencySymbol}{selectedSlipForPrint.totalDeductions?.toFixed(currencyDecimals)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="net-pay-banner">
                <div>
                  <span className="net-label">NET TAKE-HOME PAY</span>
                  <div className="net-amount">{currencySymbol}{selectedSlipForPrint.netPay?.toFixed(currencyDecimals)}</div>
                </div>
                <div className="pay-status">
                  STATUS: <strong>{selectedSlipForPrint.status || 'PAID'}</strong>
                </div>
              </div>

              <div className="signature-section">
                <div className="sig-block">
                  <div className="sig-line"></div>
                  <span>Employer / Manager Signature</span>
                </div>
                <div className="sig-block">
                  <div className="sig-line"></div>
                  <span>Employee Signature</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sync Modal */}
      {showSyncModal && (
        <div className="modal-overlay">
          <div className="modal-content glass-panel" style={{ maxWidth: '400px' }}>
            <div className="modal-header-flex">
              <h3>Sync to Accounting</h3>
              <button className="btn-secondary" onClick={() => setShowSyncModal(false)}>Close</button>
            </div>
            
            <div className="form-group" style={{ marginBottom: '24px' }}>
              <label>Select Payment Method</label>
              <NiceSelect
                value={syncPaymentMethod}
                onChange={(val) => setSyncPaymentMethod(val)}
                options={expensePaymentTypes.length > 0
                  ? expensePaymentTypes.map(pt => {
                      const val = pt.code || pt.name || (pt.displayName ? pt.displayName.toUpperCase() : '');
                      return { value: val, label: pt.displayName || pt.name || val };
                    })
                  : [
                      { value: 'CASH', label: 'Cash' },
                      { value: 'ONLINE', label: 'Online' },
                      { value: 'MIXED', label: 'Mixed' },
                      { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
                    ]}
              />
            </div>

            <button 
              className="btn-primary" 
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={confirmSyncAccounting}
              disabled={isLoading}
            >
              {isLoading ? 'Syncing...' : 'Confirm Sync'}
            </button>
          </div>
        </div>
      )}

      <style jsx>{`
        .payroll-wrapper { display: flex; flex-direction: column; gap: 32px; animation: slideUp 0.4s ease-out; }
        
        .glass-panel {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-top: 3px solid #f97316;
          border-radius: 12px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.02);
        }

        .initiate-card { padding: 32px; background: linear-gradient(135deg, #fff 0%, #fff7ed 100%); }
        .card-header h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; font-size: 20px; color: #1e293b; }
        .card-header p { margin: 0 0 24px; color: #64748b; font-size: 14px; }
        
        .text-orange-500 { color: #f97316; }
        .text-emerald { color: #10b981; }

        .run-form { display: flex; gap: 16px; align-items: flex-end; flex-wrap: wrap; }
        .form-group label { display: block; margin-bottom: 8px; font-weight: 600; color: #475569; font-size: 13px; }
        .form-group input { 
          padding: 12px; border-radius: 12px; border: 1px solid #cbd5e1; 
          font-size: 14px; background: #f8fafc; color: #1e293b; outline: none; transition: all 0.2s; 
          width: 100%; min-width: 150px;
        }
        .form-group input:focus { border-color: #f97316; box-shadow: 0 0 0 3px rgba(249, 115, 22, 0.1); }

        .btn-primary {
          padding: 12px 24px; border-radius: 12px; border: none; height: 46px;
          background: linear-gradient(135deg, #f97316 0%, #ea580c 100%);
          color: white; font-weight: 700; cursor: pointer; transition: transform 0.2s;
          box-shadow: 0 4px 12px rgba(249, 115, 22, 0.3); display: flex; align-items: center; gap: 6px;
        }
        .btn-primary:hover:not(:disabled) { transform: translateY(-2px); }
        .btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
        .btn-secondary {
          padding: 10px 18px; border-radius: 10px; border: 1px solid #cbd5e1;
          background: #ffffff; color: #475569; font-weight: 600; cursor: pointer;
        }

        .section-title { font-size: 18px; color: #1e293b; margin: 0 0 -16px; padding-left: 8px; }

        .table-container { overflow-x: auto; }
        .modern-table { width: 100%; border-collapse: collapse; text-align: left; }
        .modern-table th {
          padding: 16px 24px; font-size: 12px; font-weight: 700; color: #64748b;
          text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #e2e8f0;
        }
        .modern-table td { padding: 16px 24px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; color: #475569; font-size: 14px; font-weight: 500; }
        
        .font-bold { font-weight: 700; color: #1e293b; }
        .text-slate { color: #1e293b; }
        .text-red { color: #dc2626; }
        .text-green { color: #16a34a; font-size: 15px; }

        .status-badge { padding: 4px 10px; border-radius: 20px; font-size: 11px; font-weight: 700; display: inline-block; }
        .status-badge.paid, .status-badge.processed, .status-badge.completed, .status-badge.generated { background: #dcfce7; color: #15803d; }
        .status-badge.draft, .status-badge.pending, .status-badge.processing, .status-badge.initiated { background: #fef3c7; color: #b45309; }
        .status-badge.failed, .status-badge.cancelled, .status-badge.rejected { background: #fee2e2; color: #b91c1c; }

        .action-buttons { display: flex; gap: 8px; }
        .btn-action {
          padding: 6px 12px; border-radius: 8px; border: none; font-size: 12px; font-weight: 700;
          display: flex; align-items: center; gap: 6px; cursor: pointer; transition: all 0.2s;
        }
        .btn-action.view { background: #f1f5f9; color: #f97316; }
        .btn-action.download { background: #f1f5f9; color: #8b5cf6; }
        .btn-action.sync { background: #f1f5f9; color: #10b981; }
        .btn-action.delete { background: #fef2f2; color: #ef4444; }
        .btn-action:hover { filter: brightness(0.95); }

        .empty-state, .loading-state { text-align: center; padding: 40px !important; color: #64748b; font-weight: 600; }

        .modal-overlay { position: fixed; top: 0; right: 0; bottom: 0; left: 0; background: rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 50; padding: 24px; }
        .modal-content { width: 100%; max-width: 900px; padding: 32px; background: white; border-radius: 20px; max-height: 85vh; overflow-y: auto; }
        .modal-header-flex { display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; }
        .modal-header-flex h3 { margin: 0; font-size: 20px; color: #1e293b; }
        .modal-sub { margin: 4px 0 0; color: #64748b; font-size: 13px; }

        /* Payslip Card Styling */
        .payslip-modal-overlay { z-index: 1000; }
        .payslip-printable-container { max-width: 700px; background: white; border-radius: 16px; padding: 24px; }
        .payslip-card {
          border: 2px solid #e2e8f0; border-radius: 12px; padding: 24px; background: white; color: #0f172a;
        }
        .payslip-header { display: flex; justify-content: space-between; align-items: flex-start; }
        .company-info h2 { margin: 0; font-size: 22px; font-weight: 900; color: #ea580c; letter-spacing: -0.02em; }
        .company-info p { margin: 4px 0 0; font-size: 12px; color: #64748b; font-weight: 600; }
        .pay-period-box { text-align: right; background: #f8fafc; padding: 8px 12px; border-radius: 8px; border: 1px solid #e2e8f0; }
        .pay-period-box .label { display: block; font-size: 10px; font-weight: 800; color: #94a3b8; }
        .pay-period-box .value { font-size: 12px; font-weight: 700; color: #1e293b; }

        .divider { margin: 16px 0; border: none; border-top: 1px solid #e2e8f0; }

        .emp-details-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; background: #f8fafc; padding: 12px; border-radius: 8px; }
        .meta-label { display: block; font-size: 10px; font-weight: 800; color: #64748b; }
        .meta-value { font-size: 13px; font-weight: 700; color: #0f172a; margin-top: 2px; }

        .pay-breakdown-tables { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 20px; }
        .breakdown-box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; }
        .breakdown-box h4 { margin: 0 0 8px; font-size: 12px; font-weight: 800; color: #475569; letter-spacing: 0.05em; }
        .mini-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        .mini-table td { padding: 6px 0; border-bottom: 1px dashed #f1f5f9; }
        .mini-table td.amount { text-align: right; }

        .net-pay-banner {
          background: linear-gradient(135deg, #10b981 0%, #059669 100%);
          color: white; padding: 16px 20px; border-radius: 12px;
          display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px;
        }
        .net-label { font-size: 11px; font-weight: 800; letter-spacing: 0.05em; opacity: 0.9; }
        .net-amount { font-size: 28px; font-weight: 900; }
        .pay-status { font-size: 12px; font-weight: 600; background: rgba(255,255,255,0.2); padding: 4px 10px; border-radius: 20px; }

        .signature-section { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 32px; padding-top: 16px; }
        .sig-block { text-align: center; }
        .sig-line { border-bottom: 1px solid #94a3b8; height: 30px; margin-bottom: 6px; }
        .sig-block span { font-size: 11px; color: #64748b; font-weight: 600; }

        @media print {
          body * { visibility: hidden; }
          .payslip-printable-container, #printable-payslip, #printable-payslip * { visibility: visible; }
          .payslip-printable-container {
            position: absolute; left: 0; top: 0; width: 100%; margin: 0; padding: 0;
            box-shadow: none; border: none; background: white;
          }
          .no-print { display: none !important; }
        }

        @keyframes slideUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
    </DashboardLayout>
  );
}

