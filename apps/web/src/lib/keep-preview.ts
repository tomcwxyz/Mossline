import {editLayerSchema,type EditLayer,type GraphDocument} from "@mossline/graph-core";

type PreviewStorage={
  storage:Pick<Storage,"setItem"|"removeItem">;
  needsFullGraph:(source:GraphDocument)=>boolean;
  saveGraph:(id:string,source:GraphDocument)=>Promise<void>;
  deleteGraph:(id:string)=>Promise<void>;
  /** Returns false only if the map library has not been committed. */
  commit:(storageId:string|undefined)=>boolean;
};

/** Stage a new map under a fresh ID, then commit its library entry last.
 * Failure only rolls back writes belonging to this new map, never an old map.
 * IndexedDB and localStorage cannot share a transaction; compensate on error.
 */
export async function persistPreview(source:GraphDocument,layer:EditLayer,id:string,io:PreviewStorage):Promise<true|string>{
  if(!editLayerSchema.safeParse(layer).success)
    return "The preview changes could not be stored safely. Your unsaved preview is still open.";
  const editKey="mossline:edits:v1:"+id;
  let editsStored=false,graphStored=false;
  let storageId:string|undefined;
  try{
    if(layer.entries.length){
      io.storage.setItem(editKey,JSON.stringify(layer));
      editsStored=true;
    }
    if(io.needsFullGraph(source)){
      storageId=id;
      await io.saveGraph(storageId,source);
      graphStored=true;
    }
    if(!io.commit(storageId))throw Error("Could not keep the map in this browser.");
    return true;
  }catch(error){
    let cleanupFailed=false;
    if(editsStored)try{io.storage.removeItem(editKey);}catch{cleanupFailed=true;}
    if(graphStored&&storageId)try{await io.deleteGraph(storageId);}catch{cleanupFailed=true;}
    const message=error instanceof Error?error.message:"Could not keep the map.";
    return message+" Your unsaved preview is still open."+
      (cleanupFailed?" Some temporary storage could not be cleaned up. Export a backup before resetting browser storage.":"");
  }
}
