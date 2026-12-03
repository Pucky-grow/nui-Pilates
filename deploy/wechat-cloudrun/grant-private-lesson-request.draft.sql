-- Apply with the database administrator after V005 on the isolated test database.
GRANT SELECT,INSERT,UPDATE ON `uni_pilates_test`.`private_lesson_request` TO 'uni_pilates_runtime'@'%';
