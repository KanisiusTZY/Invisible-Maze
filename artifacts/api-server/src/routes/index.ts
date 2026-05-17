import { Router, type IRouter } from "express";
import healthRouter from "./health";
import shareRouter from "./share";
import roomsRouter from "./rooms";

const router: IRouter = Router();

router.use(healthRouter);
router.use(shareRouter);
router.use(roomsRouter);

export default router;
