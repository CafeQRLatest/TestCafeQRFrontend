import React, { useState, useEffect } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import DashboardLayout from '../../../../components/DashboardLayout';
import { hrService } from '../../../../services/hrService';
import { FaClock, FaEdit, FaTrash, FaPlus, FaCalendarAlt, FaTimes, FaSave, FaExclamationTriangle, FaCheck } from 'react-icons/fa';
import { formatTzDate } from '../../../../utils/timezoneUtils';
import { useNotification } from '../../../../context/NotificationContext';
import NiceSelect from '../../../../components/NiceSelect';
import PremiumDateTimePicker from '../../../../components/PremiumDateTimePicker';
import PremiumTimeSelect from '../../../../components/PremiumTimeSelect';
import HrInfoButton from '../../../../components/hr/HrInfoButton';
import { HistoryToolbar, HistTableWrap, HistTable, HistActionGroup } from '../../../../components/PremiumOrdersUI';

export default function TimesheetsDashboard({ embedded = false }) {
  const router = useRouter();
  const { notify, showConfirm } = useNotification();
  const [timesheets, setTimesheets] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [expandedRows, setExpandedRows] = useState(new Set());

  const showToast = (msg, type = 'success') => {
    notify(type === 'success' ? 'success' : 'error', msg);
  };

  useEffect(() => {
    if (!embedded) {
      router.replace('/owner/hr?tab=timesheets');
    }
  }, [embedded, router]);
  
  // Date filters helper
  const getLocalDateStr = (d = new Date()) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const todayStr = getLocalDateStr(new Date());
  const thirtyDaysAgoStr = getLocalDateStr(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
  const [startDate, setStartDate] = useState(thirtyDaysAgoStr);
  const [endDate, setEndDate] = useState(todayStr);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    employeeId: '',
    attendanceDate: todayStr,
    clockInTime: '',
    clockOutTime: '',
    isNextDay: false,
    status: 'PRESENT',
    punchMethod: 'MANUAL'
  });

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    fetchTimesheets();
  }, [startDate, endDate]);

  const fetchInitialData = async () => {
    try {
      const empRes = await hrService.getAllEmployees();
      setEmployees(empRes.data || []);
    } catch (err) {
      console.error('Failed to fetch employees:', err);
    }
  };

  const fetchTimesheets = async () => {
    if (startDate && endDate && startDate > endDate) {
      showToast("From Date cannot be later than To Date.", "error");
      setTimesheets([]);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      const res = await hrService.getAllAttendance(startDate, endDate);
      setTimesheets(res.data || []);
    } catch (err) {
      console.error('Failed to fetch timesheets:', err);
      showToast('Failed to fetch timesheets: ' + (err.response?.data?.message || err.message), "error");
    } finally {
      setIsLoading(false);
    }
  };

  const getNextDateStr = (dateStr) => {
    if (!dateStr) return dateStr;
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() + 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const calculateShiftPreview = (currFormData = formData) => {
    if (currFormData.status === 'ABSENT' || !currFormData.clockInTime || !currFormData.clockOutTime) {
      return null;
    }
    const [inH, inM] = currFormData.clockInTime.split(':').map(Number);
    const [outH, outM] = currFormData.clockOutTime.split(':').map(Number);
    if (isNaN(inH) || isNaN(inM) || isNaN(outH) || isNaN(outM)) return null;

    const inTotal = inH * 60 + inM;
    const outTotal = outH * 60 + outM;

    let diffMinutes = 0;
    if (currFormData.isNextDay) {
      diffMinutes = (1440 - inTotal) + outTotal;
    } else {
      diffMinutes = outTotal - inTotal;
    }

    const hours = diffMinutes / 60;
    return {
      hours,
      isValid: diffMinutes > 0 && hours <= 16,
      isOvernight: Boolean(currFormData.isNextDay)
    };
  };

  const handleTimeChange = (field, value) => {
    setFormData(prev => {
      const next = { ...prev, [field]: value };
      const inVal = field === 'clockInTime' ? value : next.clockInTime;
      const outVal = field === 'clockOutTime' ? value : next.clockOutTime;
      if (inVal && outVal && inVal.length === 5 && outVal.length === 5) {
        if (outVal < inVal) {
          next.isNextDay = true;
        } else if (outVal > inVal && prev.isNextDay && field === 'clockOutTime') {
          next.isNextDay = false;
        }
      }
      return next;
    });
  };

  const handleOpenCreate = () => {
    setEditingRecord(null);
    const now = new Date();
    const currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const activeEmps = employees.filter(e => e.isActive !== false);
    setFormData({
      employeeId: activeEmps.length > 0 ? activeEmps[0].id : '',
      attendanceDate: todayStr,
      clockInTime: currentTimeStr,
      clockOutTime: '',
      isNextDay: false,
      status: 'PRESENT',
      punchMethod: 'MANUAL'
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (record) => {
    setEditingRecord(record);
    const isOvernight = Boolean(
      record.clockInTime &&
      record.clockOutTime &&
      record.clockOutTime.substring(0, 10) !== record.clockInTime.substring(0, 10)
    );
    setFormData({
      employeeId: record.employeeId,
      attendanceDate: record.attendanceDate || todayStr,
      clockInTime: record.clockInTime ? record.clockInTime.substring(11, 16) : '',
      clockOutTime: record.clockOutTime ? record.clockOutTime.substring(11, 16) : '',
      isNextDay: isOvernight,
      status: record.status || 'PRESENT',
      punchMethod: record.punchMethod || 'MANUAL'
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!formData.employeeId) {
      showToast('Select an employee.', 'error');
      return;
    }
    if (!formData.attendanceDate) {
      showToast('Attendance date is required.', 'error');
      return;
    }
    if (formData.status !== 'ABSENT' && !formData.clockInTime) {
      showToast('Clock In time is required.', 'error');
      return;
    }

    if (formData.status !== 'ABSENT' && formData.clockInTime && formData.clockOutTime) {
      if (!formData.isNextDay && formData.clockOutTime <= formData.clockInTime) {
        showToast("Clock Out time must be later than Clock In time.", "error");
        return;
      }
      const preview = calculateShiftPreview();
      if (preview && !preview.isValid) {
        if (preview.hours <= 0) {
          showToast("Clock Out time must be later than Clock In time.", "error");
        } else {
          showToast("Invalid shift duration: Continuous shift cannot exceed 16 hours.", "error");
        }
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const formatLocalIso = (timeStr, dateStr) => {
        if (!timeStr || !timeStr.trim()) return null;
        let t = timeStr.trim();
        if (t.length === 5) t += ':00';
        return `${dateStr}T${t}`;
      };

      const outDate = formData.isNextDay ? getNextDateStr(formData.attendanceDate) : formData.attendanceDate;

      const payload = {
        employeeId: formData.employeeId,
        attendanceDate: formData.attendanceDate,
        clockInTime: formData.status === 'ABSENT' ? `${formData.attendanceDate}T00:00:00` : formatLocalIso(formData.clockInTime, formData.attendanceDate),
        clockOutTime: formData.status === 'ABSENT' ? null : formatLocalIso(formData.clockOutTime, outDate),
        status: formData.status,
        punchMethod: formData.punchMethod
      };

      if (editingRecord) {
        await hrService.updateAttendance(editingRecord.id, payload);
      } else {
        await hrService.createManualAttendance(payload);
      }

      setIsModalOpen(false);
      showToast(editingRecord ? "Timecard updated successfully" : "Timecard created successfully", "success");
      fetchTimesheets();
    } catch (err) {
      console.error('Failed to save timecard:', err);
      showToast('Failed to save timecard: ' + (err.response?.data?.message || err.message), "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = (id) => {
    showConfirm({
      title: 'Delete Timecard',
      message: 'Are you sure you want to delete this attendance record?',
      type: 'confirm',
      confirmText: 'Delete Timecard',
      confirmVariant: 'danger',
      showCancel: true,
      onConfirm: async () => {
        try {
          await hrService.deleteAttendance(id);
          showToast("Timecard deleted", "success");
          fetchTimesheets();
        } catch (err) {
          console.error('Failed to delete attendance record:', err);
          showToast('Failed to delete record: ' + (err.response?.data?.message || err.message), "error");
        }
      }
    });
  };

  const formatTime = (isoStr) => {
    if (!isoStr) return 'N/A';
    try {
      return formatTzDate(isoStr, null, { format: 'time' });
    } catch (e) {
      return isoStr;
    }
  };

  const toggleRow = (id) => {
    const newSet = new Set(expandedRows);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setExpandedRows(newSet);
  };

  return (
    <DashboardLayout title="Timesheets & Overrides" subtitle="Manage staff attendance and manual timecard overrides" bare={embedded}>
      <Head>
        <title>Timesheets | Cafe QR</title>
      </Head>

      <div className="timesheets-wrapper">
        <div className="info-alert glass-panel">
          <FaClock className="alert-icon" />
          <div className="alert-content">
            <h3>Manager Overrides</h3>
            <p>If an employee forgot to clock in via the Kiosk, you can manually adjust their timecard here to ensure accurate payroll calculations.</p>
          </div>
          <button className="btn-primary add-btn" onClick={handleOpenCreate}>
            <FaPlus /> Add Timecard
          </button>
        </div>

        {/* Date Filter Bar */}
        <HistoryToolbar className="filter-bar" style={{ flexWrap: 'wrap' }}>
          <div className="filter-group">
            <FaCalendarAlt className="filter-icon" />
            <label>From:</label>
            <PremiumDateTimePicker dateOnly value={startDate} onChange={(val) => setStartDate(val)} />
          </div>
          <div className="filter-group">
            <label>To:</label>
            <PremiumDateTimePicker dateOnly value={endDate} onChange={(val) => setEndDate(val)} />
          </div>
          <button className="btn-secondary" onClick={() => { setStartDate(todayStr); setEndDate(todayStr); }}>
            Today
          </button>
          <button className="btn-secondary" onClick={() => { setStartDate(thirtyDaysAgoStr); setEndDate(todayStr); }}>
            Last 30 Days
          </button>
          <HrInfoButton title="How timesheet hours are counted">
            <p style={{ margin: '0 0 8px' }}>Each clock-in and clock-out pair is one shift, counted from the clock-in date.</p>
            <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>
              <li>Shifts that cross midnight are kept as one continuous shift.</li>
              <li>A continuous shift cannot exceed 16 hours.</li>
              <li>Manual entries are marked MANUAL and override the punch method.</li>
            </ul>
          </HrInfoButton>
        </HistoryToolbar>

        <HistTableWrap>
          {isLoading ? (
            <div className="loading-state">Loading timesheets...</div>
          ) : (
            <HistTable>
              <thead>
                <tr>
                  <th></th>
                  <th>Employee</th>
                  <th>Date</th>
                  <th>Clock In</th>
                  <th>Clock Out</th>
                  <th>Total Hours</th>
                  <th>Break Hours</th>
                  <th>Method</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {startDate && endDate && startDate > endDate ? (
                  <tr>
                    <td colSpan="9" className="empty-state" style={{ color: '#ef4444', fontWeight: 700 }}>
                      ⚠️ Invalid Date Range: From Date cannot be later than To Date.
                    </td>
                  </tr>
                ) : timesheets.length === 0 ? (
                  <tr>
                    <td colSpan="9" className="empty-state">No timesheets recorded for selected date range.</td>
                  </tr>
                ) : (
                  timesheets.map(record => {
                    const isOvertime = Number(record.overtimeHours || 0) > 0;
                    const isShortfall = Number(record.shortfallHours || 0) > 0;
                    const isExpanded = expandedRows.has(record.id);
                    return (
                      <React.Fragment key={record.id}>
                        <tr className={isExpanded ? 'expanded-parent' : ''} onClick={() => toggleRow(record.id)}>
                          <td className="expand-icon">{isExpanded ? '▼' : '▶'}</td>
                          <td className="font-bold">{record.employeeName || 'Staff Member'}</td>
                          <td>{record.attendanceDate}</td>
                          <td className="time-badge in">
                            {record.status === 'ABSENT' || !record.clockInTime ? '--' : formatTime(record.clockInTime)}
                          </td>
                          <td className="time-badge out">
                            {record.status === 'ABSENT' 
                              ? '--' 
                              : (record.clockOutTime 
                                  ? (
                                    <>
                                      {formatTime(record.clockOutTime)}
                                      {record.clockInTime && record.clockOutTime.substring(0, 10) !== record.clockInTime.substring(0, 10) && (
                                        <span className="next-day-tag" title="Ends next calendar day">+1d</span>
                                      )}
                                    </>
                                  ) 
                                  : (record.status === 'PRESENT' ? 'Active' : '--')
                                )
                            }
                          </td>
                          <td>
                            {record.totalHoursWorked !== null && record.totalHoursWorked !== undefined ? `${record.totalHoursWorked} hrs` : '0.00 hrs'}
                            {isOvertime && <span className="overtime-flag"><FaExclamationTriangle /> OT</span>}
                            {isShortfall && (
                              <span className="shortfall-flag" style={{ background: '#fef3c7', color: '#b45309', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', marginLeft: '6px', fontWeight: '700' }}>
                                ⚠️ Shortfall ({record.shortfallHours}h)
                              </span>
                            )}
                          </td>
                          <td>
                            <span style={{color: '#854d0e', fontWeight: 700}}>{record.totalBreakHours || '0.00'} hrs</span>
                          </td>
                          <td>
                            <span className={`method-badge ${(record.punchMethod || 'MANUAL').toLowerCase()}`}>
                              {(record.punchMethod || 'MANUAL').replace('_', ' ')}
                            </span>
                          </td>
                          <td onClick={e => e.stopPropagation()}>
                            <HistActionGroup>
                              <button className="icon-btn edit" onClick={() => handleOpenEdit(record)} title="Edit Timecard"><FaEdit /></button>
                              <button className="icon-btn delete" onClick={() => handleDelete(record.id)} title="Delete Timecard"><FaTrash /></button>
                            </HistActionGroup>
                          </td>
                        </tr>
                        {isExpanded && record.segments && record.segments.length > 0 && (
                          <tr className="expanded-row">
                            <td></td>
                            <td colSpan="8" className="segments-container">
                              <div className="segments-table-wrapper">
                                <table className="segments-table">
                                  <thead>
                                    <tr>
                                      <th>Segment Type</th>
                                      <th>Clock In</th>
                                      <th>Clock Out</th>
                                      <th>Hours Worked</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {record.segments.map(seg => (
                                      <tr key={seg.id}>
                                        <td><span className={`seg-badge ${seg.segmentType.toLowerCase()}`}>{seg.segmentType}</span></td>
                                        <td>{formatTime(seg.clockInTime)}</td>
                                        <td>{seg.clockOutTime ? formatTime(seg.clockOutTime) : 'Active'}</td>
                                        <td>{seg.hoursWorked || '0.00'} hrs</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </HistTable>
          )}
        </HistTableWrap>
      </div>

      {/* Timecard Modal */}
      {isModalOpen && (
        <div className="modal-overlay">
          <div className="modal-container glass-panel">
            <div className="modal-header">
              <h2>{editingRecord ? 'Edit Timecard' : 'Add Manual Timecard'}</h2>
              <button className="close-btn" onClick={() => setIsModalOpen(false)}><FaTimes /></button>
            </div>

            <form onSubmit={handleSave} className="modal-body">
              <div className="form-group">
                <label>Employee</label>
                <NiceSelect
                  value={formData.employeeId}
                  onChange={(val) => setFormData({ ...formData, employeeId: val })}
                  placeholder="Select Employee..."
                  options={employees
                    .filter(emp => emp.isActive !== false || emp.id === formData.employeeId)
                    .map(emp => ({
                      value: emp.id,
                      label: `${emp.firstName} ${emp.lastName || ''}`.trim() + (!emp.isActive ? ' (Inactive)' : ''),
                    }))}
                />
              </div>

              <div className="form-group">
                <label>Attendance Date</label>
                <PremiumDateTimePicker
                  dateOnly
                  value={formData.attendanceDate}
                  onChange={(newDate) => {
                    setFormData(prev => {
                      let newIn = prev.clockInTime;
                      let newOut = prev.clockOutTime;
                      if (newIn && newIn.length >= 10) {
                        newIn = newDate + newIn.substring(10);
                      }
                      if (newOut && newOut.length >= 10) {
                        newOut = newDate + newOut.substring(10);
                      }
                      return { ...prev, attendanceDate: newDate, clockInTime: newIn, clockOutTime: newOut };
                    });
                  }}
                />
              </div>

              {formData.status !== 'ABSENT' && (
                <>
                  <div className="form-row">
                    <div className="form-group">
                      <label>Clock In Time</label>
                      <PremiumTimeSelect
                        value={formData.clockInTime ? (formData.clockInTime.length > 5 ? formData.clockInTime.substring(11, 16) : formData.clockInTime) : ''}
                        onChange={(e) => handleTimeChange('clockInTime', e.target.value)}
                      />
                    </div>

                    <div className="form-group">
                      <label>Clock Out Time</label>
                      <PremiumTimeSelect
                        value={formData.clockOutTime ? (formData.clockOutTime.length > 5 ? formData.clockOutTime.substring(11, 16) : formData.clockOutTime) : ''}
                        onChange={(e) => handleTimeChange('clockOutTime', e.target.value)}
                      />
                    </div>
                  </div>

                  {formData.clockInTime && formData.clockOutTime && (
                    <div className="shift-helper-box">
                      <label className="checkbox-label">
                        <input 
                          type="checkbox" 
                          checked={formData.isNextDay} 
                          onChange={(e) => setFormData({ ...formData, isNextDay: e.target.checked })} 
                        />
                        <span>
                          <strong>Ends Next Day (+1 Day: {getNextDateStr(formData.attendanceDate)})</strong>
                        </span>
                      </label>
                      
                      {(() => {
                        const preview = calculateShiftPreview();
                        if (!preview) return null;
                        if (!preview.isValid) {
                          return (
                            <div className="preview-pill error">
                              ⚠️ {preview.hours <= 0 ? 'Clock Out time must be later than Clock In time.' : 'Continuous shift cannot exceed 16 hours.'}
                            </div>
                          );
                        }
                        return (
                          <div className={`preview-pill ${preview.isOvernight ? 'overnight' : 'sameday'}`}>
                            {preview.isOvernight ? '🌙 Overnight Shift: ' : '☀️ Shift Duration: '}
                            <strong>{preview.hours.toFixed(2)} hrs</strong>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </>
              )}

              <div className="form-grid">
                <div className="form-group">
                  <label>Status</label>
                  <NiceSelect
                    value={formData.status}
                    onChange={(val) => setFormData({ ...formData, status: val })}
                    options={[
                      { value: 'PRESENT', label: 'Present' },
                      { value: 'HALF_DAY', label: 'Half Day' },
                      { value: 'ABSENT', label: 'Absent' },
                    ]}
                  />
                </div>

                <div className="form-group">
                  <label>Punch Method</label>
                  <NiceSelect
                    value={formData.punchMethod}
                    onChange={(val) => setFormData({ ...formData, punchMethod: val })}
                    options={[
                      { value: 'MANUAL', label: 'MANUAL (Override)' },
                      { value: 'PIN', label: 'PIN Entry' },
                      { value: 'FACE_SCAN', label: 'Face Scan' },
                    ]}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn-secondary" onClick={() => setIsModalOpen(false)} disabled={isSubmitting}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={isSubmitting}>
                  <FaSave /> {isSubmitting ? 'Saving...' : 'Save Timecard'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}



      <style jsx>{`
        ._t {
          position: fixed; top: 20px; right: 20px; padding: 16px 24px; border-radius: 12px;
          display: flex; align-items: center; gap: 12px; color: white; font-weight: 700; font-size: 14px;
          cursor: pointer; z-index: 99999; animation: slideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1); box-shadow: 0 10px 25px rgba(0,0,0,0.2);
        }
        ._t.success { background: #15803d; }
        ._t.error { background: #b91c1c; }
        @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }

        .timesheets-wrapper { display: flex; flex-direction: column; gap: 24px; animation: slideUp 0.4s ease-out; }
        
        .glass-panel {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-top: 3px solid #f97316;
          border-radius: 12px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.02);
        }

        .info-alert {
          display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 24px;
          background: linear-gradient(to right, #fff7ed, #f8fafc);
          border-left: 4px solid #f97316; flex-wrap: wrap;
        }
        .alert-content { flex: 1; min-width: 250px; }
        .alert-icon { font-size: 28px; color: #f97316; }
        .info-alert h3 { margin: 0 0 4px; color: #1e293b; font-size: 16px; }
        .info-alert p { margin: 0; color: #475569; font-size: 14px; }
        .add-btn { white-space: nowrap; }

        .filter-bar {
          display: flex; align-items: center; gap: 16px; padding: 16px 24px; flex-wrap: wrap;
        }
        .filter-group { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; color: #475569; }
        .filter-icon { color: #f97316; }
        .filter-group input {
          padding: 8px 12px; border-radius: 8px; border: 1px solid #cbd5e1; outline: none; background: white;
        }

        .btn-secondary {
          padding: 10px 18px; border-radius: 10px; border: 1px solid #cbd5e1;
          background: #ffffff; color: #475569; font-weight: 600; cursor: pointer;
        }
        .btn-secondary:hover { background: #f1f5f9; }

        .btn-primary {
          padding: 12px 24px; border-radius: 12px; border: none;
          background: linear-gradient(135deg, #f97316 0%, #ea580c 100%);
          color: white; font-weight: 700; cursor: pointer;
          display: flex; align-items: center; gap: 8px;
          box-shadow: 0 4px 12px rgba(249, 115, 22, 0.3); transition: transform 0.2s;
        }
        .btn-primary:hover { transform: translateY(-2px); }

        .table-container { overflow-x: auto; }
        .modern-table { width: 100%; border-collapse: collapse; text-align: left; }
        .modern-table th {
          padding: 16px 24px; font-size: 12px; font-weight: 700; color: #64748b;
          text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #e2e8f0;
        }
        .modern-table td { padding: 16px 24px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; color: #475569; font-size: 14px; font-weight: 500; }
        
        .font-bold { font-weight: 700; color: #1e293b; }
        
        .time-badge { font-family: monospace; font-weight: 600; padding: 4px 8px; border-radius: 6px; }
        .time-badge.in { background: #dcfce7; color: #15803d; }
        .time-badge.out { background: #f1f5f9; color: #475569; display: inline-flex; align-items: center; gap: 6px; }
        .next-day-tag {
          font-size: 10px; font-weight: 800; background: #fff7ed; color: #c2410c;
          padding: 1px 5px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.05em;
        }

        .shift-helper-box {
          background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px;
          padding: 12px 16px; margin-bottom: 16px; display: flex; flex-direction: column; gap: 8px;
        }
        .checkbox-label {
          display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; color: #1e293b;
        }
        .checkbox-label input[type="checkbox"] {
          width: 16px; height: 16px; accent-color: #f97316; cursor: pointer;
        }
        .preview-pill {
          display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
          border-radius: 8px; font-size: 12px; font-weight: 600; width: fit-content;
        }
        .preview-pill.overnight {
          background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa;
        }
        .preview-pill.sameday {
          background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0;
        }
        .preview-pill.error {
          background: #fef2f2; color: #991b1b; border: 1px solid #fecaca;
        }

        .overtime-flag {
          display: inline-flex; align-items: center; gap: 4px; margin-left: 8px;
          padding: 2px 6px; background: #fef2f2; color: #ef4444; border-radius: 4px; font-size: 10px; font-weight: 800;
        }

        .method-badge { padding: 4px 10px; border-radius: 20px; font-size: 11px; font-weight: 700; }
        .method-badge.face_scan { background: #fff7ed; color: #f97316; }
        .method-badge.pin { background: #fef3c7; color: #b45309; }
        .method-badge.manual { background: #f3e8ff; color: #7e22ce; }

        .action-buttons { display: flex; gap: 8px; }
        .icon-btn {
          width: 32px; height: 32px; border-radius: 8px; border: none;
          display: flex; align-items: center; justify-content: center; cursor: pointer; transition: all 0.2s;
        }
        .icon-btn.edit { background: #f1f5f9; color: #f97316; }
        .icon-btn.edit:hover { background: #fff7ed; }
        .icon-btn.delete { background: #fef2f2; color: #ef4444; }
        .icon-btn.delete:hover { background: #fee2e2; }

        .empty-state { text-align: center; padding: 40px !important; color: #64748b; font-weight: 600; }
        .loading-state { text-align: center; padding: 40px; color: #64748b; font-weight: 600; }

        .expand-icon { font-size: 10px; color: #94a3b8; cursor: pointer; text-align: center; width: 40px; }
        tr.expanded-parent td { border-bottom: none; }
        tr:not(.expanded-row):hover { background: #f8fafc; cursor: pointer; }
        .expanded-row td { padding: 0 24px 24px 0 !important; border-bottom: 1px solid #f1f5f9; background: #f8fafc; }
        
        .segments-container { padding-left: 0; }
        .segments-table-wrapper { background: white; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-top: -8px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
        .segments-table { width: 100%; border-collapse: collapse; }
        .segments-table th { padding: 8px 16px; font-size: 11px; text-transform: uppercase; color: #64748b; border-bottom: 1px solid #f1f5f9; text-align: left; }
        .segments-table td { padding: 12px 16px; font-size: 13px; color: #334155; border-bottom: 1px solid #f8fafc; }
        .segments-table tr:last-child td { border-bottom: none; }
        
        .seg-badge { padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; }
        .seg-badge.work { background: #dcfce7; color: #166534; }
        .seg-badge.break { background: #fef9c3; color: #854d0e; }

        /* Modal styling */
        .modal-overlay {
          position: fixed; top: 0; right: 0; bottom: 0; left: 0; background: rgba(15, 23, 42, 0.4);
          backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center;
          z-index: 9999; animation: fadeIn 0.2s ease-out;
        }
        .modal-container {
          width: 95%; max-width: 550px; border-radius: 24px;
          margin: 20px; max-height: 90vh; overflow-y: auto; display: flex; flex-direction: column;
          background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(16px);
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
        }
        .modal-header {
          padding: 20px 24px; display: flex; justify-content: space-between; align-items: center;
          border-bottom: 1px solid rgba(226, 232, 240, 0.8);
        }
        .modal-header h2 { margin: 0; font-size: 18px; font-weight: 800; color: #0f172a; }
        .close-btn {
          width: 32px; height: 32px; border-radius: 8px; border: none; background: #f1f5f9; color: #64748b;
          cursor: pointer; display: flex; align-items: center; justify-content: center;
        }
        .close-btn:hover { background: #fee2e2; color: #ef4444; }
        .modal-body { padding: 24px; display: flex; flex-direction: column; gap: 16px; }
        .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .form-group { display: flex; flex-direction: column; gap: 6px; }
        .form-group label { font-size: 12px; font-weight: 700; color: #475569; }
        input, select {
          padding: 10px 14px; border-radius: 10px; border: 1px solid #cbd5e1;
          background: #f8fafc; font-size: 14px; color: #1e293b; width: 100%; outline: none;
        }
        input:focus, select:focus { border-color: #f97316; background: #fff; }
        .modal-footer {
          margin-top: 16px; padding-top: 16px; border-top: 1px solid #e2e8f0;
          display: flex; justify-content: flex-end; gap: 12px;
        }

        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>
    </DashboardLayout>
  );
}
