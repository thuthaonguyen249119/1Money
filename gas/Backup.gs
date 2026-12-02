var BACKUP_FOLDER = '1Money_Backups';

function backupSpreadsheet_(prefix) {
  var id = getSpreadsheet_().getId();
  var name = prefix + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd_HHmmss');
  var folders = DriveApp.getFoldersByName(BACKUP_FOLDER);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER);
  DriveApp.getFileById(id).makeCopy(name, folder);
  return name;
}

function handleBackupCreate_() {
  return ok_({ file_name: backupSpreadsheet_('1Money_DB_Backup_'), folder_name: BACKUP_FOLDER });
}
