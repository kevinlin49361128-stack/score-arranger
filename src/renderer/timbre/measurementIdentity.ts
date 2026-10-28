/** A save retry of the same loaded recording/settings is not another performance. */
export function createMeasurementIdentity() {
 let current: {source:object; settings:string; id:string; created:string}|undefined;
 return (source:object, settings:string):{id:string;created:string} => {
  if(!current||current.source!==source||current.settings!==settings)current={source,settings,id:crypto.randomUUID(),created:new Date().toISOString()};
  return {id:current.id,created:current.created};
 };
}
