import { isSafeguardTrigger } from "./controller-status.mjs";
import { FairinoRpcError } from "./fairino-rpc.mjs";

// Called only by the deliberate Cel inschakelen action. No background reset.
export async function prepareCellEnable(rpc, { hmiEstopActive = false } = {}) {
  if (hmiEstopActive) {
    throw new FairinoRpcError(
      "Cel inschakelen geweigerd: HMI-noodstop is actief; controleer de cel en gebruik Reset",
      409,
    );
  }
  const [programState, controllerError] = await Promise.all([
    rpc.getProgramState(), rpc.getRobotErrorCode(),
  ]);
  const safeguardTrigger = isSafeguardTrigger(controllerError);
  if ((controllerError.mainCode !== 0 || controllerError.subCode !== 0) && !safeguardTrigger) {
    throw new FairinoRpcError(
      `Cel inschakelen geweigerd: controllerfout ${controllerError.mainCode}/${controllerError.subCode}; gebruik Reset nadat de oorzaak is opgelost`,
      409,
    );
  }
  if (programState !== 1 && !(programState === 2 && !safeguardTrigger)) {
    throw new FairinoRpcError(
      `Cel inschakelen geweigerd: Lua-programmastatus ${programState}; stop het programma eerst`,
      409,
    );
  }

  let resetResult = null;
  if (safeguardTrigger) {
    try {
      resetResult = await rpc.resetAllErrorsAndVerify({
        expectedError: { mainCode: 7, subCode: 15 },
      });
    } catch (error) {
      throw new FairinoRpcError(
        `Safeguard-herstel mislukt: controleer beide SI0/SI1-kanalen en de fysieke safety-reset. De robot wordt niet gestart. ${error.message}`,
        error.statusCode || 502,
      );
    }
  }
  return { programState, resetResult };
}
