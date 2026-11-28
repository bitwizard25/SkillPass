import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "@skillpass/contracts";
import type { AuthedRequest } from "../auth/rbac.js";
import { requireRoles } from "../auth/rbac.js";
import type { CoursesService } from "./service.js";

const rulesSchema = z.object({
  minAttendancePct: z.number().min(0).max(100),
  minMarksPct: z.number().min(0).max(100),
  requiresPractical: z.boolean(),
  minPracticalMarks: z.number().min(0).max(100),
});

export function createCoursesRouter(coursesService: CoursesService): Router {
  const router = Router();

  router.get("/", async (_req, res, next) => {
    try {
      const courses = await coursesService.listCourses();
      res.status(200).json({ courses });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/:courseId/rules",
    requireRoles("STATE_OFFICER", "QUALITY_REVIEWER"),
    async (req, res, next) => {
      try {
        const parsed = rulesSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError("Invalid rules", parsed.error.flatten());
        }
        const user = (req as AuthedRequest).user!;
        const version = await coursesService.createRuleVersion(
          req.params.courseId!,
          parsed.data,
          user.id,
        );
        res.status(201).json(version);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
