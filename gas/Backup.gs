function handleBackupCreate_(requestId) {
  var sheetId = (PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || '').trim();
  if (!sheetId) {
    return { ok: false, error: { code: 'MISSING_SPREADSHEET_ID', message: 'Chưa cấu hình SPREADSHEET_ID.' } };
  }

  var tz = Session.getScriptTimeZone();
  var stamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd_HHmm');
  var backupName = '1Money_DB_Backup_' + stamp;

  var folders = DriveApp.getFoldersByName('1Money_Backups');
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder('1Money_Backups');

  var sourceFile = DriveApp.getFileById(sheetId);
  var copy = sourceFile.makeCopy(backupName, folder);

  logAudit_('backup_create', 'backup', copy.getId(), requestId, { file_name: backupName });

  return {
    ok: true,
    data: {
      file_name: backupName,
      folder_name: '1Money_Backups',
      created_at: new Date().toISOString()
    }
  };
}